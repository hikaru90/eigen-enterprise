/**
 * Ports Email provides (plan/phase-module-releases.md §11): types only.
 *
 * `email.personal-mail`: Calendar reads appointments from a member's own mail and sends the
 * invitation of an accepted one from their mailbox (plan/calendar.md §7, K4, K7). Its types are an
 * SDK piece (contracts/sdk/official/mail.ts), so calendar on the SDK and the core's provider share one shape.
 */
export type {
  InvitationMailRef,
  MailPersonRef,
  PersonalInvitation,
  PersonalMail,
  PersonalMailRef,
  PersonalMailSend,
} from '../../../contracts/sdk/official/mail'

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
