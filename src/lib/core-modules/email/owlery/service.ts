import { fact, wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import type { SendSlice } from '../platform/reputation'
import { z } from 'zod'
import { env } from '$lib/server/env/private-env'
import {
  MailNotConfiguredError,
  MailSetupError,
  SenderNotVerifiedError,
  type CompanyMail,
  type SaveMailSettingsInput,
  type SendMailInput,
  type SendMailResult,
} from '$lib/server/mail/company-mail'
import type { ManagedMailConfig } from '$lib/server/mail/managed-config'
import { managedMailFromEnv } from '$lib/server/mail/managed-env'
import { LOG_ID_TAG, WEBMAIL_TAG } from '../platform/ses-events'
import { MARKETING_SOURCES } from '../platform/status'
import { defaultEmailStore, type EmailStore, type MessageRow } from '../platform/store'
import { defaultFakeMailStore, fakeSns, fakeStoreSes } from './fake-store'
import { awsErrorCode, awsSes, describeSesError, sesErrorFact, type SesApi, type SesRawSendInput, type SesCredentials, type SesEventType, type SesFactory } from './ses'
import { awsSns, EventsSetupError, type SnsApi, type SnsFactory } from './sns'
import { defaultOwleryStore, owlerySealKey, sealSecret, unsealSecret, type OwleryEvents, type OwleryStore } from './store'
import { resolveMailTransport, type MailTransport } from './transport'

/**
 * `own`: the owner's own Amazon SES account (owlery_settings). `managed`:
 * eigenEnterprise Mail (plan/managed-mail.md) — the control plane's SES tenant,
 * configured from EE_MAIL_*; own credentials, once saved, take precedence (D1).
 */
export type MailMode = 'own' | 'managed'

export type OwlerySettings = SesCredentials & { emailFrom: string } & OwleryEvents & {
  mode: MailMode
  /** The SES tenant every send names (managed mode), else null. */
  tenant: string | null
  /** Managed mode: the AWS account whose domain identities every send pins (from the events topic ARN), else null. */
  accountId: string | null
}

export type OwleryStatus =
  | { configured: false }
  | { configured: true; region: string; sender: string; senderVerified: boolean; sandbox: boolean; managed?: true; paused?: boolean }

/** D8: AWS paused the company's tenant (SendingStatus DISABLED). */
export const MANAGED_PAUSED_MESSAGE = wordFact(fact('email_managed_err_paused'), 'en')

/** Managed mode: Amazon refused the box's own key. That is the control plane's policy, never something the owner can change. */
export const MANAGED_REFUSED_MESSAGE = wordFact(fact('email_managed_err_refused'), 'en')

/**
 * H6 (plan/hosted-address.md): marketing mail never goes out from the shared
 * hosted domain — everyone's reputation rides on eigenenterprise.app.
 */
export function hostedMarketingRefusal(address: string, mailDomain: string): string {
  return `Flows can’t send from ${address}: ${mailDomain} is the free address eigenEnterprise shares with other companies, and marketing mail from it would carry everyone’s reputation. Connect your own domain in Settings › Domains and send the flow from an address on it.`
}

/** Managed mode before a default sender exists (system mail has nothing to go out from). */
export const MANAGED_NO_SENDER_MESSAGE =
  'eigenEnterprise Mail has no default sender yet. Add a domain under Email › Setup, then a sender on it under Email › Senders.'

/** The slice of the email store the one send path needs (sender check, suppression, the log, jobs). */
export type MailLog = Pick<
  EmailStore,
  'checkSender' | 'isSuppressed' | 'insertMessage' | 'updateMessage' | 'getMessage' | 'addEvent' | 'enqueueJob'
>

export type OwleryServiceDeps = {
  store: OwleryStore
  key: () => Buffer
  log: MailLog
  ses?: SesFactory
  sns?: SnsFactory
  /** eigenEnterprise Mail's config (EE_MAIL_*), or null on a box without it. */
  managed?: () => ManagedMailConfig | null
  /** The sender-reputation gate (plan/mail-reputation.md R5); the app always wires it. */
  reputation?: () => Promise<ReputationGate>
  /**
   * The hosted address's mail domain (ee's declared hostedAddress.mailDomain,
   * plan/hosted-address.md H6), or null when the company has none.
   */
  hostedMailDomain: () => Promise<string | null>
  now?: () => number
}

/** Answers whether a mail may go out under the company's sender reputation. */
export type ReputationGate = { refusal(send: SendSlice): Promise<string | null> }

/** A send refused because the sender reputation is below Amazon's criteria (R5); the message says why and what to do. */
export class ReputationHoldError extends MailSetupError {
  constructor(message: string) {
    super(message)
    this.name = 'ReputationHoldError'
  }
}

/**
 * The reputation slice a mail belongs to beside its kind and sender (plan/mail-reputation.md): its flow,
 * its campaign or the API key that sent it, else null. The SES event handler uses the same ref.
 */
export function sendRef(m: { flowId?: string | null; campaignId?: string | null; apiKey?: { id: string } | null }): string | null {
  if (m.flowId) return `flow:${m.flowId}`
  if (m.campaignId) return `campaign:${m.campaignId}`
  if (m.apiKey) return `api_key:${m.apiKey.id}`
  return null
}

/** The background job that sends a scheduled message (EmailPlatform.runJobs). */
export const SEND_SCHEDULED_JOB = 'send_scheduled'

const CACHE_MS = 30_000

const settingsInput = z.object({
  region: z
    .string()
    .trim()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d+$/, 'The region looks wrong. It is written like eu-central-1 or us-east-1.'),
  accessKeyId: z.string().trim().min(1, 'The access key ID is required.'),
  secretAccessKey: z.string().trim().min(1, 'The secret access key is required.'),
  emailFrom: z.email('The sender must be a plain email address, like hello@yourcompany.com.').trim(),
  testRecipient: z.email('Your account has no valid email address to send the test email to.'),
  updatedBy: z.string().min(1),
})

const TEST_MAIL = {
  subject: 'Email works — Eigen Enterprise',
  text: 'This is the test email from your Eigen Enterprise setup. Sign-in codes and notifications will come from this address.',
  html: '<p>This is the test email from your Eigen Enterprise setup.</p><p>Sign-in codes and notifications will come from this address.</p>',
}

/** Delivery events every configuration set forwards; the tracking set adds opens and clicks. */
const GENERAL_EVENTS: SesEventType[] = ['SEND', 'REJECT', 'BOUNCE', 'COMPLAINT', 'DELIVERY', 'DELIVERY_DELAY', 'RENDERING_FAILURE']
const TRACKING_EVENTS: SesEventType[] = [...GENERAL_EVENTS, 'OPEN', 'CLICK']

/** Verified for sending either as an address or through its whole domain. */
async function identityState(ses: SesApi, address: string): Promise<'verified' | 'pending' | 'missing'> {
  const own = await ses.getIdentity(address)
  if (own.verified) return 'verified'
  const domain = address.slice(address.lastIndexOf('@') + 1)
  if ((await ses.getIdentity(domain)).verified) return 'verified'
  return own.exists ? 'pending' : 'missing'
}

/**
 * Managed mode: the box may only read its tagged domain identities (D3), so only the domain is asked.
 * One the control plane hasn't created yet has no tag to match: Amazon says AccessDenied, not NotFound
 * (a new company's first minutes; it took the whole dashboard down, 2026-12-08).
 */
async function managedIdentityState(ses: SesApi, address: string): Promise<'verified' | 'pending' | 'missing'> {
  const domain = address.slice(address.lastIndexOf('@') + 1)
  try {
    const id = await ses.getIdentity(domain)
    return id.verified ? 'verified' : id.exists ? 'pending' : 'missing'
  } catch (err) {
    if (awsErrorCode(err) === 'AccessDeniedException') return 'missing'
    throw err
  }
}

function sandboxMessage(recipient: string): string {
  return (
    `Your Amazon SES account is still in the sandbox, so it can only send to addresses Amazon has verified. ` +
    `Amazon sent a verification email to ${recipient} — click the link inside, then try again. ` +
    `To send to anyone, request production access in the Amazon SES console.`
  )
}

/** The AWS account of eigenEnterprise Mail: the fifth field of its events topic ARN (arn:aws:sns:<region>:<account>:<name>). */
function managedAccountId(managed: ManagedMailConfig): string {
  const parts = managed.eventsTopicArn.split(':')
  const account = parts[4] ?? ''
  if (parts.length < 6 || parts[0] !== 'arn' || !/^\d{12}$/.test(account)) {
    throw new Error(`EE_MAIL_EVENTS_TOPIC_ARN is not an SNS topic ARN with an AWS account id: ${managed.eventsTopicArn}`)
  }
  return account
}

/**
 * Managed mode: the ARN of the sender's domain identity, which the control plane associated with
 * the company's tenant. Pinning it keeps Amazon from authorizing the send against an address
 * identity of the same address that exists in the account but not in the tenant (bbbecbe6:
 * "Tenant not associated with resources [identity/o.yan@cerberusblue.com]"). Own SES: undefined.
 */
function pinnedIdentity(s: OwlerySettings, fromAddress: string): { fromIdentityArn: string } | Record<string, never> {
  if (s.mode !== 'managed') return {}
  if (!s.accountId) throw new Error('eigenEnterprise Mail settings carry no AWS account id')
  const domain = fromAddress.slice(fromAddress.lastIndexOf('@') + 1).toLowerCase()
  return { fromIdentityArn: `arn:aws:ses:${s.region}:${s.accountId}:identity/${domain}` }
}

/** `"Display Name" <address>` (quotes and backslashes escaped), or the bare address. */
export function formatFrom(address: string, displayName: string | null): string {
  if (!displayName?.trim()) return address
  const name = displayName.trim().replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n]/g, ' ')
  return `"${name}" <${address}>`
}

/** A mailbox's mail (the webmail, plan/email-inbox.md S5), built as raw MIME by the inbox. */
export type MailboxSendInput = {
  /** The mailbox address the mail goes out From. */
  fromAddress: string
  /** The envelope: every address the mail is delivered to (Bcc only here, never in the raw headers). */
  recipients: SesRawSendInput['recipients']
  raw: Uint8Array
}

export const WEBMAIL_SANDBOX_MESSAGE =
  'Amazon SES is still in its sandbox, so it only delivers to verified addresses. Request production access in the AWS console.'

function suppressedMessage(addresses: string[]): string {
  const list = addresses.join(', ')
  return addresses.length === 1
    ? `${list} is on the company’s suppression list (an earlier mail bounced or was marked as spam), so nothing is sent to it. Remove it from the To, Cc or Bcc and send again, or ask the owner or an admin to check Email › Suppression.`
    : `${list} are on the company’s suppression list (earlier mail bounced or was marked as spam), so nothing is sent to them. Remove them from the To, Cc or Bcc and send again, or ask the owner or an admin to check Email › Suppression.`
}

/** Names AWS accepts for topics (256) and configuration sets (64): ee-<host>… */
export function eventResourceNames(origin: string): { topic: string; configSet: string; trackingConfigSet: string } {
  const host = new URL(origin).hostname.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  return { topic: `ee-${host}-mail-events`, configSet: `ee-${host}`, trackingConfigSet: `ee-${host}-tracking` }
}

/**
 * Owns the SES settings and every send — the one send path. Every mail is
 * checked against the senders and the suppression list and written to the
 * sent-mail log before it goes to Amazon. The process singleton is `owleryService()`.
 */
export class OwleryService implements CompanyMail {
  private cache: { at: number; value: OwlerySettings | null } | null = null
  private readonly sesFactory: SesFactory
  private readonly snsFactory: SnsFactory

  constructor(private readonly deps: OwleryServiceDeps) {
    this.sesFactory = deps.ses ?? awsSes
    this.snsFactory = deps.sns ?? awsSns
  }

  async settings(): Promise<OwlerySettings | null> {
    const now = this.deps.now?.() ?? Date.now()
    if (this.cache && now - this.cache.at < CACHE_MS) return this.cache.value
    const row = await this.deps.store.read()
    const managed = row ? null : (this.deps.managed?.() ?? null)
    const value: OwlerySettings | null = row
      ? {
          region: row.region,
          accessKeyId: row.accessKeyId,
          secretAccessKey: unsealSecret(row.sealedSecretAccessKey, this.deps.key()),
          emailFrom: row.emailFrom,
          eventsStatus: row.eventsStatus,
          eventsError: row.eventsError,
          eventsTopicArn: row.eventsTopicArn,
          eventsCallbackUrl: row.eventsCallbackUrl,
          configSet: row.configSet,
          trackingConfigSet: row.trackingConfigSet,
          mode: 'own' as const,
          tenant: null,
          accountId: null,
        }
      : managed
        ? {
            region: managed.region,
            accessKeyId: managed.accessKeyId,
            secretAccessKey: managed.secretAccessKey,
            emailFrom: (await this.deps.store.readManagedSender()) ?? '',
            // The control plane wired the configuration sets and topics (D4): ready by contract.
            eventsStatus: 'ready' as const,
            eventsError: null,
            eventsTopicArn: managed.eventsTopicArn,
            eventsCallbackUrl: null,
            configSet: managed.configSet,
            trackingConfigSet: managed.trackingConfigSet,
            mode: 'managed' as const,
            tenant: managed.tenant,
            accountId: managedAccountId(managed),
          }
        : null
    this.cache = { at: now, value }
    return value
  }

  /** Deletes the stored settings (the e2e harness reset under MAIL_TRANSPORT=fake). */
  async forgetSettings(): Promise<void> {
    await this.deps.store.clear()
    this.cache = null
  }

  /** Mail can go out: an own SES account, or eigenEnterprise Mail with a default sender. */
  async isConfigured(): Promise<boolean> {
    const s = await this.settings()
    return s !== null && s.emailFrom !== ''
  }

  /** Which mail this box uses, or null when neither own SES nor eigenEnterprise Mail is there. */
  async mode(): Promise<MailMode | null> {
    return (await this.settings())?.mode ?? null
  }

  /** eigenEnterprise Mail's static config while the box is in managed mode, else null. */
  async managedConfig(): Promise<ManagedMailConfig | null> {
    return (await this.mode()) === 'managed' ? (this.deps.managed?.() ?? null) : null
  }

  /** Managed mode: whether AWS paused the company's tenant (GetTenant). False in own mode. */
  async tenantPaused(): Promise<boolean> {
    const s = await this.settings()
    if (!s?.tenant) return false
    try {
      return (await this.client(s).getTenantSendingStatus(s.tenant)) === 'DISABLED'
    } catch (err) {
      throw new MailSetupError(describeSesError(err), { cause: err, fact: sesErrorFact(err) })
    }
  }

  /** A send failed in managed mode: the D8 pause message when the tenant is paused, else Amazon's reason. */
  private async sendFailure(s: OwlerySettings, err: unknown): Promise<string> {
    return wordFact(await this.sendFailureFact(s, err), 'en')
  }

  /** Why a managed send failed, as a stored fact (the mail log words it in the reader's language). */
  private async sendFailureFact(s: OwlerySettings, err: unknown): Promise<StoredFact> {
    if (s.tenant) {
      try {
        if ((await this.client(s).getTenantSendingStatus(s.tenant)) === 'DISABLED') return fact('email_managed_err_paused')
      } catch {
        // GetTenant failing too: Amazon's own reason for the failed send is the better message.
      }
    }
    const code = awsErrorCode(err)
    if (code === 'AccessDeniedException' || code === 'AuthorizationErrorException') {
      // Amazon's reason names the missing action and resource (ARNs, no secrets): the one clue support needs.
      console.error(`[mail] managed send refused by Amazon (${code}): ${err instanceof Error ? err.message : String(err)}`)
      return fact('email_managed_err_refused')
    }
    return sesErrorFact(err)
  }

  /** The reputation gate's reason this mail may not go out, or null. */
  private async reputationRefusal(send: SendSlice): Promise<string | null> {
    if (!this.deps.reputation) return null
    return (await this.deps.reputation()).refusal(send)
  }

  private client(s: SesCredentials): SesApi {
    return this.sesFactory({ region: s.region, accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey })
  }

  /** The SES client for the saved account. Throws MailNotConfiguredError before setup. */
  async ses(): Promise<{ ses: SesApi; settings: OwlerySettings }> {
    const s = await this.settings()
    if (!s) throw new MailNotConfiguredError()
    return { ses: this.client(s), settings: s }
  }

  private async sns(): Promise<{ sns: SnsApi; settings: OwlerySettings }> {
    const s = await this.settings()
    if (!s) throw new MailNotConfiguredError()
    return { sns: this.snsFactory(s), settings: s }
  }

  async send(input: SendMailInput): Promise<SendMailResult> {
    const s = await this.settings()
    if (!s) throw new MailNotConfiguredError()
    const source = input.source ?? 'system'
    const fromAddress = (input.from ?? s.emailFrom).trim().toLowerCase()
    if (!fromAddress) throw new MailSetupError(MANAGED_NO_SENDER_MESSAGE)
    if ((MARKETING_SOURCES as readonly string[]).includes(source)) {
      // Structure: the sender's domain against the declared hosted domain, as whole names.
      const hosted = (await this.deps.hostedMailDomain())?.toLowerCase() ?? null
      if (hosted !== null && fromAddress.slice(fromAddress.lastIndexOf('@') + 1) === hosted) {
        throw new MailSetupError(hostedMarketingRefusal(fromAddress, hosted))
      }
    }

    const check = await this.deps.log.checkSender(fromAddress)
    // The default sender passed Amazon's own check when it was saved (own SES; managed senders are domain senders only).
    if (!check.ok && (s.mode === 'managed' || fromAddress !== s.emailFrom.toLowerCase())) throw new MailSetupError(check.reason)
    const from = formatFrom(fromAddress, check.ok ? check.displayName : null)
    const tracking = check.ok && check.tracking
    const ref = sendRef(input)
    const held = await this.reputationRefusal({ origin: source, sender: fromAddress, ref })
    if (held) throw new ReputationHoldError(held)

    const scheduled = input.scheduledAt && input.scheduledAt.getTime() > (this.deps.now?.() ?? Date.now())
    // Several To / Cc / Bcc (API v1): suppressed addresses are left out (Owlery's
    // sendEmail); with no To left the mail is not sent at all.
    const multi = Boolean(input.moreTo?.length || input.cc?.length || input.bcc?.length)
    let recipients: { to: string[]; cc: string[]; bcc: string[] } | null = null
    const leftOut: string[] = []
    if (multi) {
      const keep = async (list: string[]) => {
        const out: string[] = []
        for (const r of list.map((a) => a.trim().toLowerCase())) {
          if (out.includes(r)) continue
          if (await this.deps.log.isSuppressed(r)) leftOut.push(r)
          else out.push(r)
        }
        return out
      }
      recipients = { to: await keep([input.to, ...(input.moreTo ?? [])]), cc: await keep(input.cc ?? []), bcc: await keep(input.bcc ?? []) }
    }
    const suppressed = recipients ? recipients.to.length === 0 : await this.deps.log.isSuppressed(input.to)
    if (input.inReplyTo && !(await this.deps.log.getMessage(input.inReplyTo))) {
      throw new MailSetupError('"inReplyTo" names a mail that is not in the sent-mail log.')
    }
    // A scheduled send must keep its body until the job sends it; system mail never schedules.
    const contentStored = source !== 'system' || Boolean(scheduled)
    const row = await this.deps.log.insertMessage({
      source,
      status: suppressed ? 'suppressed' : scheduled ? 'scheduled' : 'queued',
      fromAddress,
      toAddress: recipients?.to[0] ?? input.to,
      recipients,
      attachments: input.attachments && input.attachments.length > 0 ? input.attachments : null,
      inReplyTo: input.inReplyTo ?? null,
      replyTo: input.replyTo ?? null,
      subject: input.subject,
      html: contentStored ? input.html : null,
      text: contentStored ? input.text : null,
      contentStored,
      headers: input.headers ?? null,
      apiKeyId: input.apiKey?.id ?? null,
      apiKeyName: input.apiKey?.name ?? null,
      templateId: input.templateId ?? null,
      contactId: input.contactId ?? null,
      flowId: input.flowId ?? null,
      campaignId: input.campaignId ?? null,
      scheduledAt: input.scheduledAt ?? null,
    })

    if (suppressed) {
      await this.deps.log.addEvent(row.id, 'suppressed', {
        reason: recipients ? 'Every To recipient is on the suppression list.' : 'The recipient is on the suppression list.',
      })
      return { id: row.id, status: 'suppressed', messageId: null }
    }
    if (leftOut.length > 0) await this.deps.log.addEvent(row.id, 'suppressed', { reason: 'Left out: on the suppression list.', recipients: leftOut })
    if (scheduled) {
      await this.deps.log.addEvent(row.id, 'scheduled', { at: input.scheduledAt!.toISOString() })
      await this.deps.log.enqueueJob(SEND_SCHEDULED_JOB, { messageId: row.id }, input.scheduledAt!, `send:${row.id}`)
      return { id: row.id, status: 'scheduled', messageId: null }
    }
    await this.deps.log.addEvent(row.id, 'queued', null)
    const messageId = await this.deliver(s, row, { from, html: input.html, text: input.text, tracking })
    return { id: row.id, status: 'sent', messageId }
  }

  /**
   * A mailbox's mail (the webmail): the same sender check and suppression list
   * as every send, but **no sent-mail log row** — a personal mailbox is read
   * only by its member, a shared one only by its group (owner decision
   * 2026-11-12), so neither subject, recipients nor body reach `mail_messages`
   * or Logs. The general configuration set routes its events; the
   * WEBMAIL_TAG (value "1", no ids) lets the event handler recognise them and
   * still suppress bounced and complaining addresses. No open/click tracking.
   * A suppressed recipient refuses the whole mail (never silently dropped).
   */
  async sendMailboxMail(input: MailboxSendInput): Promise<{ sesMessageId: string }> {
    const s = await this.settings()
    if (!s) throw new MailNotConfiguredError()
    const fromAddress = input.fromAddress.trim().toLowerCase()
    const check = await this.deps.log.checkSender(fromAddress)
    if (!check.ok) {
      const domain = fromAddress.slice(fromAddress.lastIndexOf('@') + 1)
      throw new MailSetupError(
        `Mail can’t go out from ${fromAddress} yet: its domain ${domain} isn’t verified at Amazon SES. The owner or an admin finishes its DNS records under Email › Domains.`,
      )
    }
    const all = [...input.recipients.to, ...input.recipients.cc, ...input.recipients.bcc]
    if (all.length === 0) throw new MailSetupError('Add at least one recipient.')
    const suppressed: string[] = []
    for (const r of all) if (await this.deps.log.isSuppressed(r)) suppressed.push(r)
    if (suppressed.length > 0) throw new MailSetupError(suppressedMessage(suppressed))
    // Personal mail is one slice, never per mailbox (S5 privacy).
    const held = await this.reputationRefusal({ origin: 'webmail', sender: null, ref: null })
    if (held) throw new ReputationHoldError(held)

    const eventsWired = s.eventsStatus === 'ready' || s.eventsStatus === 'waiting'
    const configurationSet = eventsWired ? (s.configSet ?? undefined) : undefined
    const ses = this.client(s)
    let messageId: string | null
    try {
      ;({ messageId } = await ses.sendRaw({
        from: fromAddress,
        recipients: input.recipients,
        raw: input.raw,
        ...(configurationSet ? { configurationSet } : {}),
        ...(s.tenant ? { tenantName: s.tenant } : {}),
        ...pinnedIdentity(s, fromAddress),
        tags: { [WEBMAIL_TAG]: '1' },
      }))
    } catch (err) {
      // Managed mode never calls GetAccount (D8): no sandbox there.
      if (s.mode === 'managed') throw new MailSetupError(await this.sendFailure(s, err), { cause: err })
      if (awsErrorCode(err) === 'MessageRejected') {
        // Which rejection it is comes from GetAccount (structured), never from Amazon's wording.
        let sandbox = false
        try {
          sandbox = await ses.isSandbox()
        } catch {
          // GetAccount failing too: Amazon's own reason for the rejection is the better message.
        }
        if (sandbox) throw new MailSetupError(WEBMAIL_SANDBOX_MESSAGE, { cause: err })
      }
      throw new MailSetupError(describeSesError(err), { cause: err, fact: sesErrorFact(err) })
    }
    if (!messageId) throw new Error('Amazon SES accepted the mail but returned no message id')
    return { sesMessageId: messageId }
  }

  /**
   * The background job's half of a scheduled send. A cancelled or already-sent
   * message is left alone; one whose last attempt failed is retried (the job
   * retries with backoff, the timeline shows each attempt).
   */
  async sendScheduled(messageId: string): Promise<void> {
    let row = await this.deps.log.getMessage(messageId)
    if (!row || !row.scheduledAt || (row.status !== 'scheduled' && row.status !== 'failed')) return
    const s = await this.settings()
    if (!s) throw new MailNotConfiguredError()
    // The suppression list may have grown since the mail was scheduled: check every To / Cc / Bcc again.
    if (row.recipients) {
      const leftOut: string[] = []
      const keep = async (list: string[]) => {
        const out: string[] = []
        for (const r of list) {
          if (await this.deps.log.isSuppressed(r)) leftOut.push(r)
          else out.push(r)
        }
        return out
      }
      const recipients = { to: await keep(row.recipients.to), cc: await keep(row.recipients.cc), bcc: await keep(row.recipients.bcc) }
      if (recipients.to.length === 0) {
        await this.deps.log.updateMessage(row.id, { status: 'suppressed' })
        await this.deps.log.addEvent(row.id, 'suppressed', { reason: 'Every To recipient is on the suppression list.', recipients: leftOut })
        return
      }
      if (leftOut.length > 0) {
        row = await this.deps.log.updateMessage(row.id, { recipients, toAddress: recipients.to[0]! })
        await this.deps.log.addEvent(row.id, 'suppressed', { reason: 'Left out when it went out: on the suppression list.', recipients: leftOut })
      }
    } else if (await this.deps.log.isSuppressed(row.toAddress)) {
      await this.deps.log.updateMessage(row.id, { status: 'suppressed' })
      await this.deps.log.addEvent(row.id, 'suppressed', { reason: 'The recipient is on the suppression list.' })
      return
    }
    if (row.html === null || row.text === null) throw new Error(`scheduled message ${row.id} has no stored body`)
    const check = await this.deps.log.checkSender(row.fromAddress)
    if (!check.ok && (s.mode === 'managed' || row.fromAddress !== s.emailFrom.toLowerCase())) {
      await this.deps.log.updateMessage(row.id, { status: 'failed', error: check.reason })
      await this.deps.log.addEvent(row.id, 'failed', { error: check.reason })
      return
    }
    const ref = sendRef({ flowId: row.flowId, campaignId: row.campaignId, apiKey: row.apiKeyId ? { id: row.apiKeyId } : null })
    const held = await this.reputationRefusal({ origin: row.source, sender: row.fromAddress, ref })
    if (held) {
      await this.deps.log.updateMessage(row.id, { status: 'failed', error: held })
      await this.deps.log.addEvent(row.id, 'failed', { error: held, reputation: true })
      return
    }
    await this.deps.log.updateMessage(row.id, { status: 'queued' })
    await this.deps.log.addEvent(row.id, 'queued', null)
    await this.deliver(s, row, {
      from: formatFrom(row.fromAddress, check.ok ? check.displayName : null),
      html: row.html,
      text: row.text,
      tracking: check.ok && check.tracking,
    })
  }

  /** Hands one logged message to Amazon and records the outcome on its timeline. */
  private async deliver(
    s: OwlerySettings,
    row: MessageRow,
    body: { from: string; html: string; text: string; tracking: boolean },
  ): Promise<string | null> {
    const eventsWired = s.eventsStatus === 'ready' || s.eventsStatus === 'waiting'
    const configurationSet = eventsWired ? ((body.tracking ? s.trackingConfigSet : s.configSet) ?? undefined) : undefined
    try {
      if (row.recipients || row.attachments || row.inReplyTo) {
        const recipients = row.recipients ?? { to: [row.toAddress], cc: [], bcc: [] }
        const parent = row.inReplyTo ? await this.deps.log.getMessage(row.inReplyTo) : null
        const raw = await buildApiMime({
          from: body.from,
          recipients,
          replyTo: row.replyTo,
          subject: row.subject,
          html: body.html,
          text: body.text,
          headers: row.headers ?? [],
          attachments: row.attachments ?? [],
          inReplyTo: parent?.sesMessageId ? sesMessageIdHeader(parent.sesMessageId, s.region) : null,
        })
        const { messageId } = await this.client(s).sendRaw({
          from: body.from,
          recipients,
          raw,
          ...(configurationSet ? { configurationSet } : {}),
          ...(s.tenant ? { tenantName: s.tenant } : {}),
          ...pinnedIdentity(s, row.fromAddress),
          tags: { [LOG_ID_TAG]: row.id },
        })
        if (!messageId) throw new Error('Amazon SES accepted the mail but returned no message id')
        // The attachments were only kept for the send; the log keeps their names.
        await this.deps.log.updateMessage(row.id, {
          status: 'sent',
          sesMessageId: messageId,
          ...(row.attachments ? { attachments: row.attachments.map((a) => ({ ...a, content: '' })) } : {}),
        })
        await this.deps.log.addEvent(row.id, 'sent', null)
        return messageId
      }
      const { messageId } = await this.client(s).send({
        from: body.from,
        to: row.toAddress,
        subject: row.subject,
        html: body.html,
        text: body.text,
        ...(row.replyTo ? { replyTo: row.replyTo } : {}),
        ...(configurationSet ? { configurationSet } : {}),
        ...(row.headers && row.headers.length > 0 ? { headers: row.headers } : {}),
        ...(s.tenant ? { tenantName: s.tenant } : {}),
        ...pinnedIdentity(s, row.fromAddress),
        tags: { [LOG_ID_TAG]: row.id },
      })
      await this.deps.log.updateMessage(row.id, { status: 'sent', sesMessageId: messageId })
      await this.deps.log.addEvent(row.id, 'sent', null)
      return messageId
    } catch (err) {
      const errorFact = s.mode === 'managed' ? await this.sendFailureFact(s, err) : sesErrorFact(err)
      const message = wordFact(errorFact, 'en')
      await this.deps.log.updateMessage(row.id, { status: 'failed', error: message, errorFact })
      await this.deps.log.addEvent(row.id, 'failed', { error: message })
      throw new MailSetupError(message, { cause: err, fact: errorFact })
    }
  }

  async status(): Promise<OwleryStatus> {
    const s = await this.settings()
    if (!s) return { configured: false }
    const ses = this.client(s)
    try {
      if (s.mode === 'managed') {
        return {
          configured: true,
          region: s.region,
          sender: s.emailFrom,
          senderVerified: s.emailFrom !== '' && (await managedIdentityState(ses, s.emailFrom)) === 'verified',
          sandbox: false,
          managed: true,
          paused: (await ses.getTenantSendingStatus(s.tenant!)) === 'DISABLED',
        }
      }
      return {
        configured: true,
        region: s.region,
        sender: s.emailFrom,
        senderVerified: (await identityState(ses, s.emailFrom)) === 'verified',
        sandbox: await ses.isSandbox(),
      }
    } catch (err) {
      throw new MailSetupError(describeSesError(err), { cause: err, fact: sesErrorFact(err) })
    }
  }

  /** Whether Amazon accepts mail From this address right now (an address or its whole domain verified). */
  async senderVerified(address: string): Promise<boolean> {
    const { ses, settings } = await this.ses()
    try {
      return (await (settings.mode === 'managed' ? managedIdentityState : identityState)(ses, address)) === 'verified'
    } catch (err) {
      throw new MailSetupError(describeSesError(err), { cause: err, fact: sesErrorFact(err) })
    }
  }

  /** Makes another verified sender the default (system mail and sends without their own from). */
  async setDefaultSender(address: string, updatedBy: string): Promise<void> {
    if ((await this.mode()) === 'managed') await this.deps.store.writeManagedSender(address.trim().toLowerCase(), updatedBy)
    else await this.deps.store.writeEmailFrom(address.trim().toLowerCase(), updatedBy)
    this.cache = null
  }

  async saveVerified(input: SaveMailSettingsInput): Promise<void> {
    const parsed = settingsInput.safeParse(input)
    if (!parsed.success) throw new MailSetupError(parsed.error.issues[0]?.message ?? 'The email settings are incomplete.')
    const { region, accessKeyId, secretAccessKey, emailFrom, testRecipient, updatedBy } = parsed.data
    const ses = this.sesFactory({ region, accessKeyId, secretAccessKey })

    let sandbox = false
    try {
      // GetAccount first: it proves the keys and region before anything else.
      sandbox = await ses.isSandbox()
      const sender = await identityState(ses, emailFrom)
      if (sender === 'missing') await ses.createIdentity(emailFrom)
      if (sender !== 'verified') throw new SenderNotVerifiedError(emailFrom)
      if (sandbox) {
        const recipient = await identityState(ses, testRecipient)
        if (recipient === 'missing') await ses.createIdentity(testRecipient)
        if (recipient !== 'verified') throw new MailSetupError(sandboxMessage(testRecipient))
      }
      await ses.send({ from: emailFrom, to: testRecipient, ...TEST_MAIL })
    } catch (err) {
      if (err instanceof SenderNotVerifiedError || err instanceof MailSetupError) throw err
      if (sandbox && awsErrorCode(err) === 'MessageRejected') {
        throw new MailSetupError(sandboxMessage(testRecipient), { cause: err })
      }
      throw new MailSetupError(describeSesError(err), { cause: err, fact: sesErrorFact(err) })
    }

    await this.deps.store.write({
      region,
      accessKeyId,
      sealedSecretAccessKey: sealSecret(secretAccessKey, this.deps.key()),
      emailFrom,
      updatedBy,
    })
    this.cache = null
  }

  /**
   * Wires delivery events: an SNS topic, the two SES configuration sets
   * (general / with open+click tracking) pointing at it, and an HTTPS
   * subscription to `${origin}/api/mail/ses-events`. Idempotent — "Set up
   * again" re-runs it. The outcome is stored (never thrown): the Email page
   * shows it, with Amazon's reason when it failed.
   */
  async setupEvents(origin: string): Promise<OwleryEvents> {
    const { sns, settings } = await this.sns()
    if (settings.mode === 'managed') throw new MailSetupError('eigenEnterprise Mail wires delivery events itself; nothing to set up here.')
    const ses = this.client(settings)
    const names = eventResourceNames(origin)
    const callbackUrl = `${origin.replace(/\/+$/, '')}/api/mail/ses-events`
    let result: OwleryEvents
    try {
      const topicArn = await sns.createTopic(names.topic)
      await ses.ensureEventDestination({ configurationSet: names.configSet, topicArn, events: GENERAL_EVENTS })
      await ses.ensureEventDestination({ configurationSet: names.trackingConfigSet, topicArn, events: TRACKING_EVENTS })
      const { confirmed } = await sns.subscribeHttps(topicArn, callbackUrl)
      result = {
        eventsStatus: confirmed ? 'ready' : 'waiting',
        eventsError: null,
        eventsTopicArn: topicArn,
        eventsCallbackUrl: callbackUrl,
        configSet: names.configSet,
        trackingConfigSet: names.trackingConfigSet,
      }
    } catch (err) {
      result = {
        eventsStatus: 'failed',
        eventsError:
          err instanceof EventsSetupError
            ? err.message
            : awsErrorCode(err) === 'AuthorizationErrorException'
              ? 'These AWS keys may not use Amazon SNS, which tells ee when mail is delivered, bounces or is opened. Add the AmazonSNSFullAccess policy to the IAM user, then press "Set up again".'
              : describeSesError(err),
        eventsTopicArn: null,
        eventsCallbackUrl: callbackUrl,
        configSet: null,
        trackingConfigSet: null,
      }
    }
    await this.deps.store.writeEvents(result)
    this.cache = null
    return result
  }

  /** SNS confirmed (or cancelled) our subscription. */
  async markEvents(patch: Partial<OwleryEvents>): Promise<void> {
    // Managed mode: the events wiring is the control plane's; nothing is stored here.
    if ((await this.mode()) === 'managed') return
    await this.deps.store.writeEvents(patch)
    this.cache = null
  }
}

const host = globalThis as { __eeOwleryService?: OwleryService }

/** The mail transport this process runs with (MAIL_TRANSPORT, see transport.ts). Throws on bad config. */
export function configuredMailTransport(): MailTransport {
  return resolveMailTransport(env)
}

/** eigenEnterprise Mail's config from EE_MAIL_* (null without it). Throws on a partial set. */
export function configuredManagedMail(): ManagedMailConfig | null {
  return managedMailFromEnv()
}

/**
 * The process-wide Owlery service (settings cached, invalidated on save).
 * MAIL_TRANSPORT=fake swaps Amazon SES + SNS for the database-backed fake.
 */
export function owleryService(): OwleryService {
  if (!host.__eeOwleryService) {
    const transport = configuredMailTransport()
    host.__eeOwleryService = new OwleryService({
      store: defaultOwleryStore(),
      log: defaultEmailStore(),
      key: () => {
        const master = env.TENANT_MASTER_KEY
        if (!master) throw new Error('TENANT_MASTER_KEY is required to unseal the Amazon SES secret')
        return owlerySealKey(master)
      },
      managed: configuredManagedMail,
      // Lazy: the platform builds its ReputationService over this very service.
      reputation: async () => (await import('../platform/service')).emailPlatform().reputation,
      hostedMailDomain: async () => {
        const { readHostedAddress } = await import('$lib/server/ee/hosted-address')
        return (await readHostedAddress())?.mailDomain ?? null
      },
      ...(transport === 'fake' ? { ses: fakeStoreSes(defaultFakeMailStore()), sns: fakeSns } : {}),
    })
  }
  return host.__eeOwleryService
}

/**
 * The RFC 5322 Message-ID Amazon SES gives a mail it sent: the SES message id
 * at email.amazonses.com (us-east-1) or <region>.amazonses.com.
 */
export function sesMessageIdHeader(sesMessageId: string, region: string): string {
  return `<${sesMessageId}@${region === 'us-east-1' ? 'email' : region}.amazonses.com>`
}

/** The raw MIME of an API v1 mail (nodemailer's MailComposer). No Bcc header: Bcc lives in the SES envelope only. */
export async function buildApiMime(m: {
  from: string
  recipients: { to: string[]; cc: string[]; bcc: string[] }
  replyTo: string | null
  subject: string
  html: string
  text: string
  headers: { name: string; value: string }[]
  attachments: { filename: string; contentType?: string; content: string }[]
  inReplyTo: string | null
}): Promise<Buffer> {
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer')
  const composer = new MailComposer({
    from: m.from,
    ...(m.recipients.to.length > 0 ? { to: m.recipients.to } : {}),
    ...(m.recipients.cc.length > 0 ? { cc: m.recipients.cc } : {}),
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    subject: m.subject,
    text: m.text,
    html: m.html,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: [m.inReplyTo] } : {}),
    ...(m.headers.length > 0 ? { headers: m.headers.map((h) => ({ key: h.name, value: h.value })) } : {}),
    // Without a contentType, MailComposer takes it from the filename's extension.
    attachments: m.attachments.map((a) => ({ filename: a.filename, ...(a.contentType ? { contentType: a.contentType } : {}), content: Buffer.from(a.content, 'base64') })),
  })
  return composer.compile().build()
}
