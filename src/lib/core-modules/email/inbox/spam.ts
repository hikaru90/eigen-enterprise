import type { SpamDecisionInput } from '../decision-kinds'
import type { StoredMail } from './ingest'
import type { InboxStore } from './store'
import { isLlmNotConfiguredError } from '$lib/server/llm/errors'
import { mailForModel } from './mail-for-model'
import { mailboxPayer } from './payer'

/**
 * Spam sorting (owner, 2026-12-15): every mail stored in an Inbox is asked about once, as a job off
 * the delivery path. The decision model (Clef) answers one closed question, spam or wanted, and the
 * only thing an answer can do is move that one mail from Inbox to Spam, where a person sees it and
 * can say "Not spam". A prompt injection in a mail can at worst change that answer for its own mail.
 *
 * What the sorter is handed is all it can do (SpamDeps): read the mail it sorts, ask the closed
 * question, and sortToSpam. No chat model, no tools, no sending, no queue, no other write:
 * spam-sort-only.spec.ts holds every file the sorter can load to a fixed list.
 *
 * Never asked: the mailbox's own mail, and mail in a conversation the mailbox wrote in (a reply to
 * something it sent). That is structure, the stored thread, not a reading of the mail. Nor mail from a
 * sender the mailbox's reader took out of Spam before (ingest.ts decides that at arrival).
 */

export const EMAIL_MAIL_SPAM_JOB = 'email_mail_spam' as const

/**
 * Below this confidence a `spam` answer leaves the mail in the Inbox: a real mail lost in Spam costs
 * more than a spam mail seen.
 */
export const SPAM_MIN_CONFIDENCE = 0.75

type Enqueue = (job: { userId: string; dedupeKey: string; payload: { messageId: string } }) => Promise<void>

/**
 * The arrival's queue step: the payer when the mail waits for its sort (its Inbox mailbox sorts spam and
 * someone pays for it). A trusted sender's mail is not asked about: a reader already said "Not spam".
 */
export async function queueSpamSort(d: { enqueue: Enqueue; companyOwner: () => Promise<string | null> }, mail: Pick<StoredMail, 'messageId' | 'mailbox' | 'folder' | 'trustedSender'>): Promise<{ payer: string } | null> {
  if (mail.folder !== 'inbox' || !mail.mailbox.aiSpam || mail.trustedSender) return null
  const payer = await mailboxPayer(mail.mailbox, d.companyOwner)
  if (payer === null) return null
  await d.enqueue({ userId: payer, dedupeKey: `email-spam:${mail.messageId}`, payload: { messageId: mail.messageId } })
  return { payer }
}

/** Clef's answer: one of the closed set, with its confidence. */
export type SpamAnswer = { choice: 'spam' | 'wanted'; confidence: number }

export type SpamDeps = {
  /** Reads of the one mail, and the one write. Nothing else of the store is handed over. */
  store: Pick<InboxStore, 'getMessage' | 'getMailbox' | 'listAddresses' | 'threadMessages' | 'sortToSpam'>
  /** The closed question, as `payer`; `about` is who may see the decision in the log. */
  decide: (payer: string, about: string | null, input: SpamDecisionInput) => Promise<SpamAnswer>
}

/** spam = moved to Spam; kept = stays in the Inbox; not_read = gone, moved by a person, or its mailbox stopped sorting. */
export type SpamOutcome = 'spam' | 'kept' | 'not_read'

export async function sortMail(d: SpamDeps, job: { userId: string; messageId: string }): Promise<SpamOutcome> {
  const message = await d.store.getMessage(job.messageId)
  if (!message || message.folder !== 'inbox') return 'not_read'
  const box = await d.store.getMailbox(message.mailboxId)
  if (!box || !box.aiSpam) return 'not_read'
  const addresses = (await d.store.listAddresses()).filter((a) => a.mailboxId === box.id).map((a) => a.address)
  if (addresses.includes(message.from.address.trim().toLowerCase())) return 'kept'
  if ((await d.store.threadMessages(box.id, message.threadId)).some((m) => m.folder === 'sent')) return 'kept'
  const answer = await d.decide(job.userId, box.ownerUserId, {
    messageId: message.id,
    mail: mailForModel(message, { addresses, kind: box.kind }),
    checks: message.verdicts,
  })
  if (answer.choice !== 'spam' || answer.confidence < SPAM_MIN_CONFIDENCE) return 'kept'
  return (await d.store.sortToSpam(message.id)) ? 'spam' : 'not_read'
}

/**
 * One queued sort. A malformed payload fails loud. No company AI provider is not retried: one log
 * line, the mail stays in the Inbox. Anything else throws, so the queue retries and records it.
 */
export async function runSpamJob(d: SpamDeps, job: { userId: string; payload: Record<string, unknown> }): Promise<SpamOutcome | 'no_provider'> {
  const messageId = job.payload.messageId
  if (typeof messageId !== 'string' || messageId === '') throw new Error(`${EMAIL_MAIL_SPAM_JOB} job without a messageId`)
  try {
    return await sortMail(d, { userId: job.userId, messageId })
  } catch (err) {
    if (!isLlmNotConfiguredError(err)) throw err
    console.info('[email] no company AI provider: an arrived mail was not sorted for spam', { messageId })
    return 'no_provider'
  }
}
