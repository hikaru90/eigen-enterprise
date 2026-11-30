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

export type PersonalMail = {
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
