import type { RawMailSource } from './raw-source'
import type { AttachmentRow, InboxStore, MailboxRow, MessageRow, MessageVerdicts } from './store'
import type { Folder } from './types'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isCalendarPart, parseMime } from './mime'
import { RawMailTooLarge } from './raw-source'
import { VERDICTS } from './types'

/**
 * Inbound mail ingest (plan/email-inbox.md §3, S3): one SES receipt
 * notification (S3 action + topic) → the raw MIME from the inbound bucket →
 * one stored row per receiving mailbox. Routing uses structured fields only:
 * the envelope recipients (`receipt.recipients`, so Bcc arrives) looked up as
 * exact addresses, and SES's verdict statuses for the folder.
 */

/** SES receiving caps a mail at 40 MB including attachments and encoding. */
export const MAX_RAW_BYTES = 40 * 1024 * 1024

/** A notification that can never be stored (wrong action/bucket, malformed, too large): answered 4xx, not retried. */
export class IngestRejected extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IngestRejected'
  }
}

const verdict = z.object({ status: z.enum(VERDICTS) }).passthrough()

const receivedSchema = z
  .object({
    notificationType: z.literal('Received'),
    mail: z
      .object({
        messageId: z.string().min(1),
        timestamp: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'not a timestamp'),
        source: z.string(),
      })
      .passthrough(),
    receipt: z
      .object({
        recipients: z.array(z.string().min(1)).min(1),
        spamVerdict: verdict,
        virusVerdict: verdict,
        spfVerdict: verdict,
        dkimVerdict: verdict,
        dmarcVerdict: verdict,
        dmarcPolicy: z.enum(['none', 'quarantine', 'reject']).optional(),
        action: z
          .object({ type: z.string(), bucketName: z.string().optional(), objectKey: z.string().optional() })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough()

export type ReceivedNotification = z.infer<typeof receivedSchema>

/**
 * The Message of an SNS Notification on the inbound topic. `other` is a
 * well-formed notification that carries no mail (e.g. SES's setup test).
 */
export function parseReceipt(
  message: unknown,
): { kind: 'received'; notification: ReceivedNotification } | { kind: 'other'; notificationType: string } {
  const head = z.object({ notificationType: z.string().min(1) }).passthrough().safeParse(message)
  if (!head.success) throw new IngestRejected('The notification is not an SES receipt notification.')
  if (head.data.notificationType !== 'Received') return { kind: 'other', notificationType: head.data.notificationType }
  const full = receivedSchema.safeParse(message)
  if (!full.success) throw new IngestRejected(`The SES receipt notification is malformed (${full.error.issues[0]?.path.join('.')}).`)
  return { kind: 'received', notification: full.data }
}

export function verdictsOf(n: ReceivedNotification): MessageVerdicts {
  const r = n.receipt
  return { spam: r.spamVerdict.status, virus: r.virusVerdict.status, spf: r.spfVerdict.status, dkim: r.dkimVerdict.status, dmarc: r.dmarcVerdict.status }
}

/** Spam or virus FAIL, or DMARC FAIL where the sender's policy says quarantine/reject → Spam; else Inbox. */
export function folderOf(n: ReceivedNotification): Folder {
  const v = verdictsOf(n)
  const dmarcSaysSpam = v.dmarc === 'FAIL' && (n.receipt.dmarcPolicy === 'quarantine' || n.receipt.dmarcPolicy === 'reject')
  return v.spam === 'FAIL' || v.virus === 'FAIL' || dmarcSaysSpam ? 'spam' : 'inbox'
}

/** The domain of a mail address, lower case; null when it has none (a bounce's empty envelope sender). */
function domainOf(address: string): string | null {
  const at = address.lastIndexOf('@')
  const domain = at === -1 ? '' : address.slice(at + 1).trim().toLowerCase()
  return domain === '' ? null : domain
}

/**
 * The receiving checks prove that the mail comes from the domain its From names, so "Not spam" said
 * about that address holds for it. DMARC PASS says exactly that; DMARC FAIL says the opposite. A domain
 * without DMARC (GRAY) is proven by SPF for an envelope sender on the same domain (or a subdomain either
 * way) and no failed signature: SPF alone only vouches for the envelope, which a forger picks freely.
 */
export function senderVerified(n: ReceivedNotification, fromAddress: string): boolean {
  const v = verdictsOf(n)
  if (v.dmarc !== 'GRAY') return v.dmarc === 'PASS'
  if (v.spf !== 'PASS' || v.dkim === 'FAIL') return false
  const from = domainOf(fromAddress)
  const envelope = domainOf(n.mail.source)
  return from !== null && envelope !== null && (from === envelope || from.endsWith(`.${envelope}`) || envelope.endsWith(`.${from}`))
}

export type IngestLog = (event: 'received' | 'discarded', fields: Record<string, string | number>) => void

/** One mail newly stored in one mailbox (what the calendar reads appointments from, K7). */
export type StoredMail = {
  messageId: string
  mailbox: MailboxRow
  folder: Folder
  calendarPart: boolean
  /** From a sender this mailbox's reader said is no spam, and proven to be theirs: never sorted for spam. */
  trustedSender: boolean
}

/** What the inbox's own follow-ups (spam sort, push, reading ahead) need of a stored mail. */
export type ArrivedMail = Pick<StoredMail, 'messageId' | 'mailbox' | 'folder'>

export type IngestDeps = {
  store: InboxStore
  raw: RawMailSource
  /**
   * Called once per newly stored row (not for an SNS retry's duplicate). Must
   * stay quick (queue work, don't do it). A failure is logged with ids and
   * does not undo the stored mail.
   */
  received: (mail: StoredMail) => Promise<void>
  newId?: () => string
  /**
   * Deletes a raw mail object (managed mode: mail to an address nobody holds is
   * deleted, no bounce, D7). Required when ingest runs with `managed`.
   */
  discard?: (bucket: string, key: string) => Promise<void>
  /** Ids, counts and sizes only. Default: console.info. */
  log?: IngestLog
}

export type IngestResult = {
  /** Rows newly stored (one per mailbox). */
  stored: number
  /** Mailboxes that already had this SES message (an SNS retry). */
  duplicates: number
  /** Envelope recipients that reach no enabled mailbox (unknown address, or a disabled mailbox). */
  skipped: number
}

const defaultLog: IngestLog = (event, fields) => console.info(`[inbox] ${event}`, fields)

/** eigenEnterprise Mail: the shared bucket holds every company's mail under its own prefix (D9). */
export type ManagedIngest = { prefix: string }

export async function ingestReceived(
  deps: IngestDeps,
  n: ReceivedNotification,
  bucket: string,
  managed?: ManagedIngest,
): Promise<IngestResult> {
  const action = n.receipt.action
  if (action.type !== 'S3') throw new IngestRejected(`The receipt action is ${action.type}, not S3.`)
  if (action.bucketName !== bucket) throw new IngestRejected('The receipt names a bucket that is not this company’s inbound bucket.')
  if (!action.objectKey) throw new IngestRejected('The receipt has no S3 object key.')
  const key = action.objectKey
  if (managed && !key.startsWith(`${managed.prefix}/`)) {
    throw new IngestRejected('The receipt names an object outside this company’s prefix of the inbound bucket.')
  }
  const newId = deps.newId ?? randomUUID
  const log = deps.log ?? defaultLog
  const sesMessageId = n.mail.messageId

  // Exact address lookup; one row per mailbox, however many of its addresses received the mail.
  const recipients = [...new Set(n.receipt.recipients.map((r) => r.trim().toLowerCase()))]
  const found = await deps.store.mailboxesFor(recipients)
  const targets = new Map<string, MailboxRow>()
  for (const { mailbox } of found) if (mailbox.disabledAt === null) targets.set(mailbox.id, mailbox)
  const reaching = new Set(found.filter((f) => f.mailbox.disabledAt === null).map((f) => f.address))
  // A domain's catch-all takes mail to an address no mailbox holds (a disabled mailbox's address stays skipped).
  const known = new Set(found.map((f) => f.address))
  const unknown = recipients.filter((r) => !known.has(r))
  if (unknown.length > 0) {
    const catchAlls = new Map((await deps.store.listCatchAlls()).map((c) => [c.domain, c.mailboxId]))
    for (const r of unknown) {
      const catchAllId = catchAlls.get(r.slice(r.lastIndexOf('@') + 1))
      if (!catchAllId) continue
      const mailbox = await deps.store.getMailbox(catchAllId)
      if (!mailbox || mailbox.disabledAt !== null) continue
      targets.set(mailbox.id, mailbox)
      reaching.add(r)
    }
  }
  const skipped = recipients.filter((r) => !reaching.has(r)).length
  if (targets.size === 0) {
    if (managed) {
      if (!deps.discard) throw new Error('managed ingest needs discard to delete mail nobody receives')
      await deps.discard(bucket, key)
      log('discarded', { sesMessageId, skipped })
      return { stored: 0, duplicates: 0, skipped }
    }
    log('received', { sesMessageId, stored: 0, duplicates: 0, skipped, sizeBytes: 0 })
    return { stored: 0, duplicates: 0, skipped }
  }

  let raw: Uint8Array
  try {
    raw = await deps.raw.getRaw(bucket, key)
  } catch (err) {
    if (err instanceof RawMailTooLarge) throw new IngestRejected(err.message)
    throw err
  }
  if (raw.byteLength > MAX_RAW_BYTES) throw new IngestRejected(`The received mail object is ${raw.byteLength} bytes, over the SES receiving cap.`)
  const mail = await parseMime(raw)
  const from = mail.from ?? (n.mail.source.trim() ? { name: null, address: n.mail.source.trim() } : null)
  if (!from) throw new IngestRejected('The mail has neither a From header nor an envelope sender.')

  const arrivesIn = folderOf(n)
  const sender = from.address.trim().toLowerCase()
  const verified = senderVerified(n, sender)
  const verdicts = verdictsOf(n)
  const blocked = verdicts.virus === 'FAIL'
  const receivedAt = new Date(n.mail.timestamp)
  const threadIds = [...new Set([...(mail.inReplyTo ? [mail.inReplyTo] : []), ...mail.references])]

  let stored = 0
  let duplicates = 0
  for (const mailbox of targets.values()) {
    const id = newId()
    // "Not spam" was said about this sender: over the spam verdict, never over a virus or a sender not proven.
    const trustedSender = verified && !blocked && (await deps.store.isTrustedSender(mailbox.id, sender))
    const folder: Folder = trustedSender ? 'inbox' : arrivesIn
    const row: MessageRow & { sesMessageId: string } = {
      id,
      mailboxId: mailbox.id,
      folder,
      threadId: (await deps.store.threadOf(mailbox.id, threadIds)) ?? newId(),
      messageId: mail.messageId,
      sesMessageId,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      from,
      to: mail.to,
      cc: mail.cc,
      bcc: [],
      subject: mail.subject,
      snippet: mail.snippet,
      textBody: mail.textBody,
      htmlBody: mail.htmlBody,
      receivedAt,
      readAt: null,
      starred: false,
      verdicts,
      rawS3Key: key,
      sizeBytes: raw.byteLength,
      createdAt: new Date(),
    }
    const attachments: AttachmentRow[] = mail.attachments.map((a) => ({ id: newId(), messageId: id, ...a, blocked, createdAt: row.createdAt }))
    const out = await deps.store.insertReceived(row, attachments)
    if (out.stored) {
      stored += 1
      try {
        await deps.received({ messageId: id, mailbox, folder, calendarPart: mail.attachments.some(isCalendarPart), trustedSender })
      } catch (err) {
        console.error('[inbox] after-receive work failed', { messageId: id, mailboxId: mailbox.id, error: err instanceof Error ? err.message : String(err) })
      }
    } else duplicates += 1
  }
  log('received', { sesMessageId, stored, duplicates, skipped, sizeBytes: raw.byteLength })
  return { stored, duplicates, skipped }
}
