import { fact, wordFact, type StoredFact } from '$lib/i18n/stored-fact'
/**
 * The company's email contract, shared by every part of the app that sends mail.
 *
 * Delivery belongs to the Owlery email module (modules/email/owlery): it alone holds
 * the Amazon SES credentials and talks to SES. Everything else sends through
 * `companyMail()` from '$lib/server/mail' and never sees a credential.
 */

export type SendMailInput = {
  to: string
  subject: string
  html: string
  text: string
  /** Optional Reply-To so inbox replies reach the submitter. */
  replyTo?: string
  /** A sender address (Email › Senders); omitted = the company's default sender. */
  from?: string
  /**
   * Who sent it, for the sent-mail log. `system` (the default: sign-in codes,
   * notifications) never stores the body in the log.
   */
  source?: 'system' | 'agent' | 'api' | 'test' | 'template' | 'flow' | 'double_opt_in' | 'campaign'
  /** The API key that sent it (source `api`). */
  apiKey?: { id: string; name: string }
  templateId?: string
  contactId?: string
  flowId?: string
  /** The campaign this mail is part of (source `campaign`). */
  campaignId?: string
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: { name: string; value: string }[]
  /** Send later: the log holds it as "scheduled" and the background job sends it. */
  scheduledAt?: Date
  /**
   * API v1 (Owlery's /api/v1/emails): more To recipients after `to`, Cc, Bcc
   * (one mail, everyone in its headers but Bcc), attachments, and the logged
   * mail this one answers. Any of them makes the mail go out as raw MIME.
   */
  moreTo?: string[]
  cc?: string[]
  bcc?: string[]
  attachments?: SendMailAttachment[]
  /** A sent-mail log id (mail_messages); In-Reply-To / References point at its Message-ID. */
  inReplyTo?: string
}

/** One attachment; content as base64; without contentType it follows from the filename. */
export type SendMailAttachment = { filename: string; contentType?: string; content: string }

/**
 * The log row id and what happened: sent now, held as scheduled, or not sent
 * because the recipient is on the suppression list.
 */
export type SendMailResult = {
  id: string
  status: 'sent' | 'scheduled' | 'suppressed'
  messageId: string | null
}

export type SaveMailSettingsInput = {
  region: string
  accessKeyId: string
  secretAccessKey: string
  emailFrom: string
  /** A real test email goes here before anything is saved. */
  testRecipient: string
  updatedBy: string
}

export type CompanyMail = {
  isConfigured(): Promise<boolean>
  send(input: SendMailInput): Promise<SendMailResult>
  /**
   * Save the SES settings only after a real test email went through with them.
   * Throws SenderNotVerifiedError while Amazon still waits for the sender to
   * click its verification link; MailSetupError for everything else.
   */
  saveVerified(input: SaveMailSettingsInput): Promise<void>
}

export class MailNotConfiguredError extends Error {
  /** The same reason as a stored fact, for rows that keep why (a paused campaign). */
  readonly fact: StoredFact = fact('email_err_not_configured')
  constructor() {
    super(wordFact(fact('email_err_not_configured'), 'en'))
    this.name = 'MailNotConfiguredError'
  }
}

/** The sender address exists at Amazon but its owner has not clicked the verification link yet. */
export class SenderNotVerifiedError extends Error {
  constructor(readonly emailFrom: string) {
    super(
      `Amazon sent a verification email to ${emailFrom}. Open it, click the link inside, then try again.`,
    )
    this.name = 'SenderNotVerifiedError'
  }
}

/** A setup or delivery problem, already phrased for the person reading it. */
export class MailSetupError extends Error {
  /** The same reason as a stored fact when it has one, for rows that keep why (a mail, a paused campaign). */
  readonly fact: StoredFact | undefined
  constructor(message: string, options?: { cause?: unknown; fact?: StoredFact }) {
    super(message, options)
    this.fact = options?.fact
    this.name = 'MailSetupError'
  }
}
