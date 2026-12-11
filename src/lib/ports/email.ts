/**
 * Ports Email provides (plan/phase-module-releases.md §11): types only.
 *
 * `email.personal-mail`: Calendar reads appointments from a member's own mail and sends the
 * invitation of an accepted one from their mailbox (plan/calendar.md §7, K4, K7).
 */
export type MailPersonRef = { name: string | null; address: string }

/** A mail in a member's own personal mailbox, as the appointment reading needs it. */
export type PersonalMailRef = {
  mailbox: { id: string; address: string; aliases: string[] }
  message: {
    id: string
    mailboxId: string
    folder: string
    subject: string
    from: MailPersonRef
    to: MailPersonRef[]
    cc: MailPersonRef[]
    receivedAt: Date
    textBody: string | null
    htmlBody: string | null
  }
}

/**
 * An iMIP mail sent from the member's own mailbox: an invitation (the iCalendar REQUEST built for
 * it as organizer), or with `method: 'REPLY'` their answer to someone else's invitation (the
 * REPLY built for it as the attendee; `ics` then gets the sending mailbox as that attendee).
 * `method` left out is a REQUEST — the port's first shape, which published calendar bundles send.
 */
export type PersonalInvitation = {
  mailboxId: string
  to: MailPersonRef[]
  subject: string
  text: string
  method?: 'REQUEST' | 'REPLY'
  ics: (sender: MailPersonRef) => string
}

/** A mail in any mailbox the person reads, as the invitation reading needs it. */
export type InvitationMailRef = {
  messageId: string
  folder: string
  /** `addresses`: its own and its aliases, lower case. */
  mailbox: { id: string; kind: 'personal' | 'shared'; addresses: string[] }
}

export type PersonalMail = {
  /** Who reads the mailbox: its holder, or the people of a shared one's group. */
  readers(mailboxId: string): Promise<string[]>
  /** The mail when this person may read its mailbox now (shared ones included); null otherwise. */
  invitationMail(userId: string, messageId: string): Promise<InvitationMailRef | null>
  /** The text of that mail's text/calendar parts, in order. */
  calendarParts(userId: string, messageId: string): Promise<string[]>
  /** The mail when it sits in this member's own personal mailbox; null otherwise (shared, someone else's, gone). */
  personalMail(userId: string, messageId: string): Promise<PersonalMailRef | null>
  /**
   * Sends from the member's mailbox. A refusal of the mail service (a disabled mailbox, an
   * unverified domain, a suppressed address …) is `{ sent: false, reason }`; anything else throws.
   */
  sendInvitation(
    userId: string,
    mail: PersonalInvitation,
  ): Promise<{ sent: true } | { sent: false; reason: string }>
}

/**
 * `email.mail-domains`: the email platform's mail domains and how this server sends, as Domains
 * reads them. Its types are an SDK piece (contracts/sdk/official/mail-domains.ts), so the domains
 * module on the SDK and the core's provider (modules/index.ts) share one shape.
 */
export type {
  EmailMailDomains,
  HostedMailUse,
  MailDomain,
  MailRecordInput,
} from '../../../contracts/sdk/official/mail-domains'
