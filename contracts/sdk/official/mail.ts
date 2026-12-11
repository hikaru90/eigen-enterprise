import type { OfficialModuleContext } from './module'

/**
 * Mail a person may read, as an official module may ask for it (plan/phase-module-repos.md, "mail":
 * Email is core). The core decides access with Email's own rules — the mailboxes the person reads
 * (personal: only its member; shared: its group) and the Company-mail rule (the owner and admins see
 * what the company sends) — and only then reads mail, restricted to exactly that. A module never
 * reads a mailbox on its own. Subjects and snippets only; `href` opens the mail where Email shows
 * it (which checks access again). Spam and Trash are left out.
 *
 * The core's module host injects the service as `ctx.mail`; `mailOf(ctx)` reads it and fails loud
 * where no host injected one.
 */

/** One mail exchanged with the asked addresses. */
export type MailWithItem = {
  id: string
  /** Received from them, or sent to them. */
  direction: 'received' | 'sent'
  /** A mailbox the person reads (its address), or the company's own sending. */
  via: { kind: 'mailbox'; address: string } | { kind: 'company'; status: string }
  subject: string
  snippet: string | null
  at: Date
  /** Where to open it: the Inbox reader or Email › Logs. */
  href: string
}

export type ModuleMail = {
  /**
   * Mail from or to these addresses (lower case) that this person may read: the newest `limit` of
   * their mailboxes' mail, then the newest `limit` the company sent (only when the Company-mail
   * rule lets them), each newest first.
   */
  mailWith(personId: string, addresses: string[], limit: number): Promise<MailWithItem[]>
  /**
   * Appended (calls on the SDK): the company's transactional sending (Email's company mail), as a
   * system send (no body in the mail log). `isConfigured` false: mail is not set up on this server.
   */
  company: CompanyMailSender
}

/** One transactional mail from the company. */
export type CompanyMailInput = { to: string; subject: string; html: string; text: string; replyTo?: string }

export type CompanyMailSender = {
  isConfigured(): Promise<boolean>
  send(input: CompanyMailInput): Promise<unknown>
}

/** What the host adds to a module's context for this service. */
export type WithMail = { mail: ModuleMail }

/** The mail service of this module's context; throws when the host injected none. */
export function mailOf(ctx: OfficialModuleContext): ModuleMail {
  const mail = (ctx as OfficialModuleContext & Partial<WithMail>).mail
  if (!mail) throw new Error(`module ${ctx.moduleId}: its context has no mail service (the core's module host injects ctx.mail)`)
  return mail
}
