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

/** An invitation sent from the member's own mailbox (the iCalendar REQUEST built for it as organizer). */
export type PersonalInvitation = {
  mailboxId: string
  to: MailPersonRef[]
  subject: string
  text: string
  ics: (organizer: MailPersonRef) => string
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
 * reads them (Settings › Domains and `domains.list`, plan/domains-one-claim.md D2).
 */

/** A DNS record a mail domain needs (the fields of the platform's `DnsRecord` Domains reads). */
export type MailRecordInput = {
  purpose: string
  type: 'MX' | 'TXT' | 'CNAME'
  name: string
  /** Null only for a DKIM key the owner published outside ee. */
  value: string | null
  priority: number | null
}

/** A mail domain as the email platform keeps it. */
export type MailDomain = {
  name: string
  /** Amazon SES verified it: mail can be sent from it. */
  sendable: boolean
  /** Receiving is switched on for it. */
  receiving: boolean
  records: readonly MailRecordInput[]
}

export type EmailMailDomains = {
  /** Every mail domain of the email platform. */
  list(): Promise<MailDomain[]>
  /** How this server sends: its own Amazon SES, the managed service, or null (email not set up). */
  mode(): Promise<'own' | 'managed' | null>
  /**
   * "Use the free address" (plan/hosted-address.md H4): adds the hosted mail domain, and hello@ on it
   * as the default sender once Amazon has verified it. Idempotent; a refusal throws a plain sentence.
   */
  useHosted(mailDomain: string, by: string): Promise<HostedMailUse>
}

/** What the email platform did with the hosted mail domain. */
export type HostedMailUse = {
  added: boolean
  /** Amazon has verified the domain: mail can go out. */
  ready: boolean
  /** hello@<mailDomain> once it is a sender (verified); null while it waits. */
  sender: { address: string; isDefault: boolean } | null
}
