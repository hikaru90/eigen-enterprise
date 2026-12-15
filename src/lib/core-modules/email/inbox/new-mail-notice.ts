import type { ArrivedMail } from './ingest'
import type { MessageRow } from './store'
import type { InboxDeps } from './service'
import { mailboxReaders, readableMailboxes } from './service'
import { inboxHref } from './url'

/**
 * New mail on the bell and the person's devices (wish 30d8194f: "ich bekomme neue mails nicht mit").
 * Decisions (plan/progress.md): only mail stored into a mailbox's Inbox folder notifies (never Spam —
 * SES's verdicts already put it there — nor sent or drafts, which are not received); every person who
 * reads the mailbox now is told (its holder, or its group's people); not the person who sent it
 * themselves (the sender address is one of their own: their sign-in address or an address of a mailbox
 * they read — an exact address comparison, no reading of the mail); a person can switch it off
 * (newMailNotificationsEnabled, default on, notifications.settings_set). The push goes out at once,
 * before the AI triage: the summary is never waited for. The notification shows sender and subject,
 * and opening it opens the mail. Nothing here decides what a mail means.
 */

export const INBOX_PAGE = '/m/email/inbox'
/** The bell lists unread inbox mail of the last days, newest first, at most this many. */
export const BELL_MAIL_DAYS = 3
export const BELL_MAIL_MAX = 20

export type NewMailPush = { title: string; body: string; url: string; tag: string }

export type NewMailNoticeDeps = {
  inbox: InboxDeps
  /** Of these people, the ones who want new-mail notifications (their setting, default on). */
  wanting: (userIds: readonly string[]) => Promise<string[]>
  /** Their own addresses: sign-in address plus every address of a mailbox they read (lower case). */
  ownAddresses: (userId: string) => Promise<Set<string>>
  push: (userId: string, payload: NewMailPush) => Promise<void>
  log?: (message: string, fields: Record<string, string>) => void
}

/** Sender as people know them: the display name, else the address. */
export function senderOf(from: MessageRow['from']): string {
  return from.name?.trim() || from.address
}

export function mailHref(mailboxId: string, messageId: string): string {
  return inboxHref(INBOX_PAGE, { box: mailboxId, m: messageId })
}

export function pushFor(mail: Pick<MessageRow, 'id' | 'mailboxId' | 'from' | 'subject'>, noSubject: string): NewMailPush {
  return {
    title: senderOf(mail.from),
    body: mail.subject.trim() || noSubject,
    url: mailHref(mail.mailboxId, mail.id),
    tag: `mail:${mail.id}`,
  }
}

/** Who is told about this stored mail: the mailbox's readers who want it and did not send it. */
export async function newMailRecipients(deps: NewMailNoticeDeps, mail: ArrivedMail, from: string): Promise<string[]> {
  if (mail.folder !== 'inbox') return []
  const readers = await mailboxReaders(deps.inbox, mail.mailbox.id)
  const sender = from.trim().toLowerCase()
  const notSender: string[] = []
  for (const id of readers) if (!(await deps.ownAddresses(id)).has(sender)) notSender.push(id)
  return deps.wanting(notSender)
}

/**
 * The after-receive hook: pushes to every recipient. A failed push to one person is logged with ids and
 * does not keep the others from theirs; the bell shows the mail either way (it reads the mail itself).
 */
export async function notifyNewMail(deps: NewMailNoticeDeps, mail: ArrivedMail, noSubject: string): Promise<void> {
  if (mail.folder !== 'inbox') return
  const row = await deps.inbox.store.getMessage(mail.messageId)
  if (!row) throw new Error(`The stored mail ${mail.messageId} is gone before its notification.`)
  const people = await newMailRecipients(deps, mail, row.from.address)
  const payload = pushFor(row, noSubject)
  const log = deps.log ?? ((message, fields) => console.error(message, fields))
  const results = await Promise.allSettled(people.map((id) => deps.push(id, payload)))
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      log('[inbox] new-mail push failed', {
        messageId: mail.messageId,
        userId: people[i]!,
        error: r.reason instanceof Error ? r.reason.message : String(r.reason),
      })
    }
  })
}

export type MailBellItem = { key: string; kind: 'mail'; title: string; detail: string; href: string; at: string }

/**
 * The bell's mail: unread mail in the Inbox of every mailbox the person reads, received in the last
 * BELL_MAIL_DAYS days, not sent by themselves — none when they switched new-mail notifications off.
 * An item leaves when the mail is read (or moved out of the Inbox); marking it read on the bell
 * only marks the bell item.
 */
export async function mailBellItems(deps: NewMailNoticeDeps, userId: string, now: Date, noSubject: string): Promise<MailBellItem[]> {
  if ((await deps.wanting([userId])).length === 0) return []
  const own = await deps.ownAddresses(userId)
  const since = now.getTime() - BELL_MAIL_DAYS * 24 * 60 * 60 * 1000
  const out: MailBellItem[] = []
  for (const box of await readableMailboxes(deps.inbox, userId)) {
    const listed = await deps.inbox.store.listMessages(box.id, { folder: 'inbox', filter: 'unread', sort: 'newest' }, BELL_MAIL_MAX)
    for (const msg of listed) {
      if (msg.receivedAt.getTime() < since || own.has(msg.from.address.trim().toLowerCase())) continue
      const p = pushFor(msg, noSubject)
      out.push({ key: `mail:${msg.id}`, kind: 'mail', title: p.title, detail: p.body, href: p.url, at: msg.receivedAt.toISOString() })
    }
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, BELL_MAIL_MAX)
}
