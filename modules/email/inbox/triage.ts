import type { MailDecisionInput } from '../decision-kinds'
import type { KnowledgePage } from './company-knowledge'
import type { DraftStore } from './draft-store'
import type { StoredMail } from './ingest'
import type { InboxStore, MailboxRow, MessageRow } from './store'
import type { TodoRow, TriageRow, TriageStore } from './triage-store'
import { isLlmNotConfiguredError } from '$lib/server/llm/errors'
import { formatRecipients, quotedReply, replyRecipients, replySubject } from './compose'
import { mailForModel, type MailForModel } from './mail-for-model'
import { writeReply } from './reply-write'
import { writeSummary, writeTodos, type MailChat } from './triage-write'

/**
 * Reading arrived mail ahead, off the delivery path: the ingest queues one job per mail stored in an
 * Inbox folder; the job asks Jev what the mail asks for, and the LLM writes the to-dos or a summary.
 * Spam, the mailbox's own mail and anything that arrived before this existed are never read. A failed
 * or refused model call leaves the mail as it is and the queue tries again.
 *
 * This file and everything it imports has no way to send mail (never-sends.spec.ts proves it).
 */

export const EMAIL_MAIL_TRIAGE_JOB = 'email_mail_triage' as const

/** How much of the mail looks for matching company pages. */
const KNOWLEDGE_QUERY_CHARS = 1_500

type Enqueue = (job: { userId: string; dedupeKey: string; payload: { messageId: string } }) => Promise<void>

/** Who a mailbox's AI work is for and billed to: its one reader, else (a group) the company's owner. Null = nobody reads it. */
export async function mailboxPayer(
  box: Pick<MailboxRow, 'ownerUserId' | 'groupId'>,
  companyOwner: () => Promise<string | null>,
): Promise<string | null> {
  if (box.ownerUserId !== null) return box.ownerUserId
  return box.groupId === null ? null : companyOwner()
}

export async function queueTriage(d: { enqueue: Enqueue; companyOwner: () => Promise<string | null> }, mail: StoredMail): Promise<boolean> {
  if (mail.folder !== 'inbox' || (!mail.mailbox.aiTriage && !mail.mailbox.aiReplies)) return false
  const userId = await mailboxPayer(mail.mailbox, d.companyOwner)
  if (userId === null) return false
  await d.enqueue({ userId, dedupeKey: `email-triage:${mail.messageId}`, payload: { messageId: mail.messageId } })
  return true
}

export type TriageDeps = {
  store: Pick<InboxStore, 'getMailbox' | 'getMessage' | 'listAddresses' | 'threadMessages'>
  drafts: Pick<DraftStore, 'forParents'>
  triage: TriageStore
  /** Jev, as `payer`; `about` is who may see the decision in the log. */
  asksForAction: (payer: string, about: string | null, input: MailDecisionInput) => Promise<boolean>
  asksForReply: (payer: string, about: string | null, input: MailDecisionInput) => Promise<boolean>
  chat: MailChat
  /** The reader's language; for a group's mailbox the company's. */
  language: (box: MailboxRow, payer: string) => Promise<string>
  /** What the whole company may read that fits the mail; never one person's own knowledge. */
  knowledge: (payer: string, query: string) => Promise<KnowledgePage[]>
  /** The name a reply is signed with. */
  senderName: (box: MailboxRow) => Promise<string>
  now?: () => Date
  newId?: () => string
}

export type TriageOutcome = 'done' | 'not_read'

export async function triageMail(d: TriageDeps, job: { userId: string; messageId: string }): Promise<TriageOutcome> {
  const message = await d.store.getMessage(job.messageId)
  if (!message || (message.folder !== 'inbox' && message.folder !== 'archive')) return 'not_read'
  const box = await d.store.getMailbox(message.mailboxId)
  if (!box || (!box.aiTriage && !box.aiReplies)) return 'not_read'
  const addresses = (await d.store.listAddresses()).filter((a) => a.mailboxId === box.id).map((a) => a.address)
  if (addresses.includes(message.from.address.trim().toLowerCase())) return 'not_read'
  const mail = mailForModel(message, { addresses, kind: box.kind })
  if (!(await d.triage.getMany([message.id])).has(message.id)) await readAhead(d, job.userId, box, message, mail)
  if (box.aiReplies) await prepareReply(d, job.userId, box, message, mail)
  return 'done'
}

async function readAhead(d: TriageDeps, payer: string, box: MailboxRow, message: MessageRow, mail: MailForModel): Promise<void> {
  const about = box.ownerUserId
  const input: MailDecisionInput = { messageId: message.id, mail }
  const [needsAction, needsReply] = await Promise.all([
    box.aiTriage ? d.asksForAction(payer, about, input) : null,
    box.aiReplies ? d.asksForReply(payer, about, input) : null,
  ])
  let todos: string[] = []
  let summary: string | null = null
  if (needsAction !== null) {
    const write = { userId: payer, mail, language: await d.language(box, payer) }
    if (needsAction) todos = await writeTodos(d.chat, write)
    else summary = await writeSummary(d.chat, write)
  }
  const row: TriageRow = {
    messageId: message.id,
    needsAction,
    needsReply,
    summary,
    replyState: needsReply ? 'wanted' : 'none',
    createdAt: d.now?.() ?? new Date(),
  }
  await d.triage.save(
    row,
    todos.map((text, position): TodoRow => ({
      id: d.newId?.() ?? crypto.randomUUID(),
      messageId: message.id,
      position,
      text,
      takenBy: null,
      takenAt: null,
      taskId: null,
    })),
  )
}

/**
 * A mail that needs a reply gets one as a draft in its mailbox, marked as prepared by the AI. To the
 * sender only, whatever the mail says. Not when someone already answered or started to.
 */
async function prepareReply(d: TriageDeps, payer: string, box: MailboxRow, message: MessageRow, mail: MailForModel): Promise<void> {
  if ((await d.triage.getMany([message.id])).get(message.id)?.replyState !== 'wanted') return
  const answered = async () => {
    const thread = await d.store.threadMessages(box.id, message.threadId)
    const sent = thread.some((m) => m.folder === 'sent' && m.receivedAt >= message.receivedAt)
    return { thread, yes: sent || (await d.drafts.forParents([message.id])).length > 0 }
  }
  const before = await answered()
  const to = replyRecipients(message, new Set(mail.mailbox.addresses), 'reply').to
  if (before.yes || to.length === 0) {
    await d.triage.finishReply(message.id, null)
    return
  }
  const reply = await writeReply(d.chat, {
    userId: payer,
    mail,
    sender: await d.senderName(box),
    earlier: before.thread.filter((m) => m.id !== message.id && m.receivedAt <= message.receivedAt && m.folder !== 'spam' && m.folder !== 'trash'),
    knowledge: await d.knowledge(payer, `${message.subject}\n${mail.text.slice(0, KNOWLEDGE_QUERY_CHARS)}`),
  })
  const at = d.now?.() ?? new Date()
  await d.triage.finishReply(
    message.id,
    (await answered()).yes
      ? null
      : {
          id: d.newId?.() ?? crypto.randomUUID(),
          mailboxId: box.id,
          mode: 'reply',
          parentId: message.id,
          to: formatRecipients(to),
          cc: '',
          bcc: '',
          subject: replySubject(message.subject),
          body: `${reply}${quotedReply(message)}`,
          origin: 'ai',
          version: 1,
          sendingAt: null,
          createdBy: null,
          updatedBy: null,
          createdAt: at,
          updatedAt: at,
        },
  )
}

/**
 * One queued reading. A malformed payload fails loud. No company AI provider is not retried: one log
 * line, the mail stays as it is. Anything else throws, so the queue retries and records it.
 */
export async function runTriageJob(
  d: TriageDeps,
  job: { userId: string; payload: Record<string, unknown> },
): Promise<TriageOutcome | 'no_provider'> {
  const messageId = job.payload.messageId
  if (typeof messageId !== 'string' || messageId === '') throw new Error(`${EMAIL_MAIL_TRIAGE_JOB} job without a messageId`)
  try {
    return await triageMail(d, { userId: job.userId, messageId })
  } catch (err) {
    if (!isLlmNotConfiguredError(err)) throw err
    console.info('[email] no company AI provider: an arrived mail was not read ahead', { messageId })
    return 'no_provider'
  }
}

