import type { MailPerson, MessageRow } from './store'

/** How much of a mail's text a model reads (the newest text comes first in a reply). */
export const MAIL_MODEL_CHARS = 20_000

/** An arrived mail as data for the models: what a reader sees, nothing about the company. */
export type MailForModel = {
  mailbox: { addresses: string[]; kind: 'personal' | 'shared' }
  received_at: string
  from: MailPerson
  to: MailPerson[]
  cc: MailPerson[]
  subject: string
  text: string
}

export function mailForModel(m: MessageRow, mailbox: MailForModel['mailbox']): MailForModel {
  return {
    mailbox,
    received_at: m.receivedAt.toISOString(),
    from: m.from,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    text: (m.textBody ?? m.htmlBody ?? '').slice(0, MAIL_MODEL_CHARS),
  }
}
