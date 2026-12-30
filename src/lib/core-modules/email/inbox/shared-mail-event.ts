import type { ArrivedMail } from './ingest'

export type SharedMailReceived = { messageId: string; threadId: string; mailboxId: string }

export type SharedMailDeps = {
  /** The stored mail's thread; null when the mail is gone. */
  threadOf: (messageId: string) => Promise<string | null>
  emit: (payload: SharedMailReceived) => Promise<void>
}

/**
 * `email.shared_mail_received`: a mail that stayed in a shared mailbox's Inbox (arrival-live.ts calls
 * this once the spam sort kept it). A personal mailbox's mail is its holder's and is never announced.
 * Ids only: who may read the mail is decided when it is read (email.mail_read).
 */
export async function announceSharedMail(d: SharedMailDeps, mail: ArrivedMail): Promise<void> {
  if (mail.mailbox.kind !== 'shared' || mail.folder !== 'inbox') return
  const threadId = await d.threadOf(mail.messageId)
  if (threadId === null) return
  await d.emit({ messageId: mail.messageId, threadId, mailboxId: mail.mailbox.id })
}
