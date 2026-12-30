import { fact, wordFact } from '$lib/i18n/stored-fact'
import { resolveMx, resolveTxt } from 'node:dns/promises'
import { z } from 'zod'
import type { DbHandle } from '$lib/kernel/db-stores'
import { env } from '$lib/server/env/private-env'
import { MailSetupError } from '$lib/server/mail/company-mail'
import { ReceivingSetupError, receivingService, type ReceivingService, type ReceivingState } from '../owlery/receiving'
import { owleryService, SEND_SCHEDULED_JOB, sendRef, type OwleryService } from '../owlery/service'
import { awsErrorCode, describeSesError, NO_DOMAIN_IDENTITY, type DomainIdentityInfo } from '../owlery/ses'
import {
  DKIM_SELECTOR,
  dnsRecords,
  generateDkimKeyPair,
  inboundMxSeen,
  mailFromDomain,
  normalizeDomain,
  registrableDomain,
  type DnsRecord,
  type DnsStatus,
  type MxRecord,
} from './dns'
import { CampaignService } from './campaigns/service'
import type { CampaignEmit } from './campaigns/events'
import { AudienceService, CONTACT_BULK_JOB, FLOW_STEP_JOB } from './flows/service'
import { ReputationService } from './reputation-service'
import { isRepeatableEngagement, parseSesEvent, type ParsedSesEvent } from './ses-events'
import { isSnsUrl, type SnsMessage } from './sns-signature'
import { nextStatus, type MessageStatus } from './status'
import { defaultEmailStore, type DomainRow, type EmailStore, type JobRow, type MessageRow } from './store'
import { normalizeEmail } from './suppression'
import { emailBrandFromCssVars, withEmailDesign, type EmailBrand } from './templates/brand'
import { mailAssetPath } from './design/asset-urls'
import { readBrandEmail, readBrandFonts, type BrandEmail } from './design/brand-email'
import { loadEmailFonts } from './templates/email-fonts'
import type { EmailLogo } from './templates/owl/library'
import { TemplateService } from './templates/service'
import { applyIdentityCheck, dueForCheck } from './verification'
import { mailAnalytics } from './analytics/service'
import { webhookSealKey } from './webhooks/secret'
import { WebhookService } from './webhooks/service'
import { DbWebhookStore, WEBHOOK_DISPATCH_JOB } from './webhooks/store'

/**
 * The email platform (plan/phase-polish-1.md P-6): sender domains, senders,
 * the sent-mail log, suppressions, SES delivery events and the module's
 * background work. Sending itself stays in OwleryService.send — the one send
 * path; this service only adds what surrounds it.
 */

/** created_by of a domain os added because the company bought it (DM5). */
export const BOUGHT_DOMAIN_CREATOR = 'domains'

/**
 * The creator of the hosted address's mail domain (plan/hosted-address.md H4):
 * the background check makes hello@ on it the default sender once Amazon has
 * verified it (useHostedDomain).
 */
export const HOSTED_DOMAIN_CREATOR = 'hosted-address'

/** The sender a hosted mail domain gets (plan/hosted-address.md §1). */
export const HOSTED_SENDER_LOCAL = 'hello'

/** D8: managed mode, a domain the control plane has not created at SES yet. */
export const MANAGED_DOMAIN_PENDING_FACT = fact('email_domain_err_managed_pending')
export const MANAGED_DOMAIN_PENDING_MESSAGE = wordFact(MANAGED_DOMAIN_PENDING_FACT, 'en')

export type DomainView = DomainRow & { records: DnsRecord[]; sendable: boolean }

/** `mail_suppressions.source` for an address a webmail send bounced or complained on (no message id: there is no log row). */
export const WEBMAIL_SUPPRESSION_SOURCE = 'webmail'

/** Thrown for anything the owner did wrong or must do first; the message is shown as is. */
export class EmailPlatformError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmailPlatformError'
  }
}

export type JobHandler = (job: JobRow) => Promise<void>

export type EmailPlatformDeps = {
  owlery: OwleryService
  store: EmailStore
  /** DNS TXT lookup for the DMARC check (node:dns in the app). */
  resolveTxt: (name: string) => Promise<string[][]>
  /** DNS MX lookup: the receiving warning and the inbound MX check (node:dns in the app). */
  resolveMx: (name: string) => Promise<MxRecord[]>
  /** The AWS side of receiving (receipt rules, bucket, topic). */
  receiving: ReceivingService
  /** The addresses that should receive mail on these domains (enabled mailboxes, aliases included). */
  receivingRecipients: (domainIds: string[]) => Promise<string[]>
  /** GET a URL (SNS SubscribeURL confirmation). */
  fetch: typeof fetch
  /** The company's Brand as email tokens (layouts and templates). */
  brand: () => Promise<EmailBrand>
  /** The company's design system for emails (Brand › Design system); null without one. */
  brandEmail?: () => Promise<BrandEmail | null>
  /** The company's logo in the email asset library (the newest one); null without one. */
  logo?: () => Promise<EmailLogo | null>
  /** The database for contacts and flows (stage 3). */
  db: DbHandle
  /** This server's public https origin, for unsubscribe and confirm links. */
  origin: () => string
  /** Puts campaign and campaign-mail events on the kernel event bus (src/lib/kernel/event-catalog.ts). */
  emit: CampaignEmit
  now?: () => Date
}

const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+$/

/** node:dns codes for "the name has no such records" (as opposed to a failed lookup). */
const NO_RECORDS = new Set(['ENODATA', 'ENOTFOUND'])

const dnsCode = (err: unknown): string | null =>
  err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : null

export type DomainReceivingResult = {
  domain: DomainView
  /** Set when Amazon refused part of the receiving setup; the switch itself is saved. */
  receivingError: string | null
}

export class EmailPlatform {
  /** Extra job kinds (stage 3 flows) register here. */
  private readonly handlers = new Map<string, JobHandler>()
  /** Extra work on every tick before the job queue runs (outbound webhooks drain their outbox here). */
  private readonly tickSteps: { name: string; run: () => Promise<unknown> }[] = []
  /** Called after every applied SES event (stage 3: contacts unsubscribe on hard bounce/complaint). */
  private readonly eventListeners: ((e: ParsedSesEvent, message: MessageRow) => Promise<void>)[] = []

  /** Templates and layouts (stage 2). */
  readonly templates: TemplateService
  /** Contact lists and flows (stage 3). */
  readonly audience: AudienceService
  /** Sender reputation: the ledger, Amazon's verdict, the send gate (plan/mail-reputation.md). */
  readonly reputation: ReputationService
  /** Campaigns: one email to everyone on some lists, now or later, in batches (Owlery's campaigns). */
  readonly campaigns: CampaignService

  constructor(private readonly deps: EmailPlatformDeps) {
    this.templates = new TemplateService({
      store: deps.store,
      owlery: deps.owlery,
      brand: deps.brand,
      ...(deps.brandEmail ? { brandEmail: deps.brandEmail } : {}),
      ...(deps.logo ? { logo: deps.logo } : {}),
      origin: deps.origin,
      confirmationOf: async (templateId) => (await this.audience.listLists()).filter((l) => l.doiTemplateId === templateId).map((l) => l.name),
    })
    this.audience = new AudienceService({
      db: deps.db,
      owlery: deps.owlery,
      templates: this.templates,
      enqueue: (kind, payload, runAt, dedupeKey) => deps.store.enqueueJob(kind, payload, runAt, dedupeKey),
      origin: deps.origin,
      isSender: async (address) => (await deps.store.getSenderByAddress(address)) !== null,
      ...(deps.now ? { now: deps.now } : {}),
    })
    this.reputation = new ReputationService({ store: deps.store, owlery: deps.owlery, ...(deps.now ? { now: deps.now } : {}) })
    this.campaigns = new CampaignService({
      db: deps.db,
      owlery: deps.owlery,
      templates: this.templates,
      audience: this.audience,
      store: deps.store,
      emit: deps.emit,
      origin: deps.origin,
      ...(deps.now ? { now: deps.now } : {}),
    })
    // Campaign stats: the first delivery, open, click, bounce, complaint of each campaign mail.
    this.eventListeners.push((e, message) => this.campaigns.applyEvent(e, message))
    this.handlers.set(FLOW_STEP_JOB, (job) => this.audience.runJob(job))
    this.handlers.set(CONTACT_BULK_JOB, (job) => this.audience.runBulkJob(job))
    // A hard bounce or a spam complaint also unsubscribes the address from every list.
    this.eventListeners.push(async (e) => {
      for (const s of e.suppress) {
        await this.audience.unsubscribeEverywhere(s.email, s.reason === 'COMPLAINT' ? 'COMPLAINED' : 'BOUNCED')
      }
    })
    this.handlers.set(SEND_SCHEDULED_JOB, async (job) => {
      const id = job.payload.messageId
      if (typeof id !== 'string') throw new Error('send_scheduled job without messageId')
      await this.deps.owlery.sendScheduled(id)
    })
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  registerJob(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler)
  }

  /** Asked before the job queue runs: an admin paused it (analytics/service.ts, Owlery's worker control). */
  private jobsPaused: (() => Promise<boolean>) | null = null

  pauseJobsWhen(paused: () => Promise<boolean>): void {
    this.jobsPaused = paused
  }

  /** A step of the module's background tick, run before the job queue (its failure is logged, never stops the tick). */
  registerTickStep(name: string, run: () => Promise<unknown>): void {
    this.tickSteps.push({ name, run })
  }

  onSesEvent(listener: (e: ParsedSesEvent, message: MessageRow) => Promise<void>): void {
    this.eventListeners.push(listener)
  }

  get store(): EmailStore {
    return this.deps.store
  }

  get owlery(): OwleryService {
    return this.deps.owlery
  }

  // ─── domains ───────────────────────────────────────────────────────────────

  /** The receiving MX record's status: null while receiving is off, else whether DNS shows it. */
  private async inboundMx(d: DomainRow): Promise<DnsStatus | null> {
    if (!d.receiving) return null
    try {
      return inboundMxSeen(await this.deps.resolveMx(d.name), d.region) ? 'SUCCESS' : 'PENDING'
    } catch (err) {
      return NO_RECORDS.has(dnsCode(err) ?? '') ? 'PENDING' : 'TEMPORARY_FAILURE'
    }
  }

  private async view(d: DomainRow): Promise<DomainView> {
    const row = await this.followAccount(d)
    return { ...row, records: dnsRecords(row, await this.inboundMx(row)), sendable: row.status === 'SUCCESS' }
  }

  /**
   * The SES account mail runs on now is the one truth for a domain's records (region, DKIM, MAIL FROM, MX).
   * A row stored under an earlier account (own SES in another region, then eigenEnterprise Mail) is
   * checked again at the current one before anyone sees it, so no page asks for the old account's records.
   */
  private async followAccount(d: DomainRow): Promise<DomainRow> {
    const settings = await this.deps.owlery.settings()
    if (!settings || settings.region === d.region) return d
    return this.checkAtAmazon(d)
  }

  async listDomains(): Promise<DomainView[]> {
    return Promise.all((await this.deps.store.listDomains()).map((d) => this.view(d)))
  }

  async getDomain(id: string): Promise<DomainView | null> {
    const d = await this.deps.store.getDomain(id)
    return d ? this.view(d) : null
  }

  /** The domain's MX records right now (by priority) — shown before receiving is turned on. */
  async currentMx(id: string): Promise<MxRecord[]> {
    const d = await this.deps.store.getDomain(id)
    if (!d) throw new EmailPlatformError('That domain does not exist (any more).')
    try {
      return (await this.deps.resolveMx(d.name)).sort((a, b) => a.priority - b.priority || a.exchange.localeCompare(b.exchange))
    } catch (err) {
      if (NO_RECORDS.has(dnsCode(err) ?? '')) return []
      throw new EmailPlatformError(
        `Could not look up the current MX records of ${d.name} (${dnsCode(err) ?? 'DNS error'}). Try again in a moment.`,
      )
    }
  }

  /**
   * Registers the domain at Amazon with our own DKIM key and its MAIL FROM subdomain —
   * or, when the SES account already has it (set up in the console, or the default
   * sender's domain), adopts it as it is: Amazon's DKIM records and MAIL FROM, no new key.
   */
  async addDomain(input: string, createdBy: string): Promise<DomainView> {
    let name: string
    try {
      name = normalizeDomain(input)
    } catch (err) {
      throw new EmailPlatformError((err as Error).message)
    }
    if (await this.deps.store.getDomainByName(name)) throw new EmailPlatformError(`${name} is already added.`)
    const { ses, settings } = await this.deps.owlery.ses()
    // Managed mode (D4, D6): the control plane creates the identity with Easy DKIM; os only records the wish.
    if (settings.mode === 'managed') return this.view(await this.insertManagedDomain(name, settings.region, createdBy, false))
    let existing
    try {
      existing = await ses.getDomainIdentity(name)
    } catch (err) {
      throw new EmailPlatformError(describeSesError(err))
    }
    if (existing.exists) return this.adoptDomain(name, settings.region, existing, createdBy)
    const keys = generateDkimKeyPair()
    try {
      await ses.createDomainIdentity({
        domain: name,
        dkimSelector: DKIM_SELECTOR,
        dkimPrivateKey: keys.privateKey,
        mailFromDomain: mailFromDomain(name),
      })
    } catch (err) {
      throw new EmailPlatformError(describeSesError(err))
    }
    const row = await this.deps.store.insertDomain({
      name,
      region: settings.region,
      status: 'PENDING',
      dkimSelector: DKIM_SELECTOR,
      publicKey: keys.publicKey,
      mailFromDomain: mailFromDomain(name),
      dkimStatus: 'PENDING',
      mailFromStatus: 'PENDING',
      isVerifying: true,
      createdBy,
    })
    return this.view(row)
  }

  /** Managed mode: only the wish is recorded; the control plane creates the identity (Easy DKIM) from report.mail.domains. */
  private insertManagedDomain(name: string, region: string, createdBy: string, receiving: boolean): Promise<DomainRow> {
    return this.deps.store.insertDomain({
      name,
      region,
      status: 'NOT_STARTED',
      dkimSelector: DKIM_SELECTOR,
      publicKey: null,
      dkimTokens: [],
      mailFromDomain: null,
      isVerifying: true,
      errorMessage: MANAGED_DOMAIN_PENDING_MESSAGE,
      errorFacts: [MANAGED_DOMAIN_PENDING_FACT],
      receiving,
      createdBy,
    })
  }

  /**
   * A domain the company bought through eigenEnterprise (plan/managed-domains.md
   * DM5): it becomes a mail domain with sending and receiving, because the
   * control plane writes every record (DKIM, MAIL FROM, MX, DMARC) into the zone
   * it hosts. Idempotent: a domain already added stays as it is. Managed mode
   * only — with the company's own Amazon SES those records would not match.
   */
  async addBoughtDomain(input: string): Promise<{ added: boolean; domain: DomainView }> {
    let name: string
    try {
      name = normalizeDomain(input)
    } catch (err) {
      throw new EmailPlatformError((err as Error).message)
    }
    const settings = await this.deps.owlery.settings()
    if (settings?.mode !== 'managed') {
      throw new EmailPlatformError(
        `${name} was bought through eigenEnterprise, and its email records are written for eigenEnterprise Mail. This server sends with ${settings ? 'your own Amazon SES' : 'no email yet'}, so add ${name} under Email › Setup yourself.`,
      )
    }
    const existing = await this.deps.store.getDomainByName(name)
    if (existing) return { added: false, domain: await this.view(existing) }
    return { added: true, domain: await this.view(await this.insertManagedDomain(name, settings.region, BOUGHT_DOMAIN_CREATOR, true)) }
  }

  /**
   * The free address's mail domain (plan/hosted-address.md H4), given by the
   * caller from ee's declared hostedAddress (never guessed from a name). It
   * becomes a managed mail domain with receiving, like a bought one: the
   * control plane creates the identity and writes every record. Once Amazon
   * has verified it, hello@<domain> is a sender and the default sender — now
   * when it already is verified, else when the background check sees it turn
   * verified (refreshDomain). Idempotent. Managed mode only.
   */
  async useHostedDomain(
    input: string,
    by: string,
  ): Promise<{ added: boolean; domain: DomainView; sender: { address: string; isDefault: boolean } | null }> {
    let name: string
    try {
      name = normalizeDomain(input)
    } catch (err) {
      throw new EmailPlatformError((err as Error).message)
    }
    const settings = await this.deps.owlery.settings()
    if (settings?.mode !== 'managed') {
      throw new EmailPlatformError(
        `${name} is the free address eigenEnterprise hosts, and its mail goes out through eigenEnterprise Mail. This server sends with ${settings ? 'your own Amazon SES' : 'no email yet'}, so use a domain of your own under Email › Setup.`,
      )
    }
    const existing = await this.deps.store.getDomainByName(name)
    const row = existing ?? (await this.insertManagedDomain(name, settings.region, HOSTED_DOMAIN_CREATOR, true))
    const sender = row.status === 'SUCCESS' ? await this.hostedSender(row, by, true) : null
    return { added: !existing, domain: await this.view(row), sender }
  }

  /** hello@ on the verified hosted domain as a sender; the default when asked now, or when there is none yet. */
  private async hostedSender(row: DomainRow, by: string, makeDefault: boolean): Promise<{ address: string; isDefault: boolean }> {
    const address = `${HOSTED_SENDER_LOCAL}@${row.name}`
    await this.deps.store.upsertSender({ address, displayName: null, domainId: row.id, createdBy: by })
    const { settings } = await this.deps.owlery.ses()
    const current = settings.emailFrom.toLowerCase()
    if (current !== address && (makeDefault || current === '')) await this.deps.owlery.setDefaultSender(address, by)
    return { address, isDefault: current === address || makeDefault || current === '' }
  }

  /** Stores a domain the SES account already has, with the records Amazon set up for it. */
  private async adoptDomain(name: string, region: string, check: DomainIdentityInfo, createdBy: string): Promise<DomainView> {
    const easy = check.dkimOrigin !== 'EXTERNAL'
    const row = await this.deps.store.insertDomain({
      name,
      region,
      dkimSelector: easy ? DKIM_SELECTOR : (check.dkimTokens[0] ?? DKIM_SELECTOR),
      publicKey: null,
      dkimTokens: easy ? check.dkimTokens : null,
      mailFromDomain: check.mailFromDomain,
      adopted: true,
      createdBy,
      ...applyIdentityCheck(check, await this.dmarcRecords(name), this.now()),
    })
    return this.view(row)
  }

  /** How many DMARC records the registrable domain publishes (RFC 7489: exactly one, else none applies). */
  private async dmarcRecords(domain: string): Promise<number> {
    try {
      const txt = await this.deps.resolveTxt(`_dmarc.${registrableDomain(domain)}`)
      return txt.filter((parts) => parts.join('').toUpperCase().startsWith('V=DMARC1')).length
    } catch {
      // NXDOMAIN / no TXT: no DMARC record (yet).
      return 0
    }
  }

  /** Reads Amazon's verification state (+ our DMARC lookup) and stores the next state. */
  async refreshDomain(id: string): Promise<DomainView> {
    const d = await this.deps.store.getDomain(id)
    if (!d) throw new EmailPlatformError('That domain does not exist (any more).')
    return this.view(await this.checkAtAmazon(d))
  }

  /** The stored row after asking the current SES account about the domain; the row takes that account's region. */
  private async checkAtAmazon(d: DomainRow): Promise<DomainRow> {
    const id = d.id
    const { ses, settings } = await this.deps.owlery.ses()
    const region = settings.region
    let check
    try {
      check = await ses.getDomainIdentity(d.name)
    } catch (err) {
      // Managed mode: the box key may only read identities tagged for this box, so one the control
      // plane hasn't created yet is AccessDenied (no tag to match), not NotFound.
      if (settings.mode === 'managed' && awsErrorCode(err) === 'AccessDeniedException') check = NO_DOMAIN_IDENTITY
      else throw new EmailPlatformError(describeSesError(err))
    }
    if (settings.mode === 'managed') {
      if (!check.exists) {
        return this.deps.store.updateDomain(id, {
          region,
          status: 'NOT_STARTED',
          errorMessage: MANAGED_DOMAIN_PENDING_MESSAGE,
      errorFacts: [MANAGED_DOMAIN_PENDING_FACT],
          isVerifying: true,
          lastCheckedAt: this.now(),
        })
      }
      // Easy DKIM: Amazon's tokens become the three CNAMEs dns.ts shows.
      const next = applyIdentityCheck(check, await this.dmarcRecords(d.name), this.now())
      const row = await this.deps.store.updateDomain(id, { ...next, region, dkimTokens: check.dkimTokens, mailFromDomain: check.mailFromDomain })
      // The hosted address turned verified: hello@ on it, the default unless the owner chose another meanwhile.
      if (d.createdBy === HOSTED_DOMAIN_CREATOR && d.status !== 'SUCCESS' && row.status === 'SUCCESS') {
        await this.hostedSender(row, HOSTED_DOMAIN_CREATOR, false)
      }
      return row
    }
    const next = applyIdentityCheck(check, await this.dmarcRecords(d.name), this.now())
    // An adopted domain follows Amazon's DKIM and MAIL FROM, which the owner may change in the console.
    const adopted = d.adopted && check.exists
      ? { dkimTokens: check.dkimOrigin === 'EXTERNAL' ? null : check.dkimTokens, mailFromDomain: check.mailFromDomain }
      : {}
    return this.deps.store.updateDomain(id, { ...next, ...adopted, region })
  }

  /** "Re-check": restarts the background checks for a failed domain too. */
  async recheckDomain(id: string): Promise<DomainView> {
    await this.deps.store.updateDomain(id, { isVerifying: true })
    return this.refreshDomain(id)
  }

  async setDomainTracking(id: string, tracking: boolean): Promise<DomainView> {
    return this.view(await this.deps.store.updateDomain(id, { tracking }))
  }

  async deleteDomain(id: string): Promise<void> {
    const d = await this.deps.store.getDomain(id)
    if (!d) return
    // Checked before Amazon is touched: mailbox addresses hold the domain (ON DELETE RESTRICT).
    const mailboxes = await this.deps.store.mailboxesOnDomain(id)
    if (mailboxes > 0) {
      throw new EmailPlatformError(
        `${mailboxes} ${mailboxes === 1 ? 'mailbox still uses' : 'mailboxes still use'} ${d.name} — remove or move ${mailboxes === 1 ? 'it' : 'them'} first (Email settings › Mailboxes).`,
      )
    }
    const { ses, settings } = await this.deps.owlery.ses()
    if (settings.emailFrom.toLowerCase().endsWith(`@${d.name}`)) {
      throw new EmailPlatformError(
        `${settings.emailFrom} is your default sender (it sends sign-in codes). Make another sender the default first.`,
      )
    }
    // An adopted domain was in the SES account before ee: it stays there. Managed mode: the control plane removes it (D4).
    if (!d.adopted && settings.mode !== 'managed') {
      try {
        await ses.deleteIdentity(d.name)
      } catch (err) {
        throw new EmailPlatformError(describeSesError(err))
      }
    }
    await this.deps.store.deleteDomain(id)
  }

  // ─── receiving (plan/email-inbox.md S2) ────────────────────────────────────

  /** Where receiving stands at Amazon, or null before Amazon SES is connected. */
  receivingState(): Promise<ReceivingState | null> {
    return this.deps.receiving.state()
  }

  /** Every address that should receive mail now: enabled mailboxes on domains with receiving on. */
  async receivingRecipients(): Promise<string[]> {
    const ids = (await this.deps.store.listDomains()).filter((d) => d.receiving).map((d) => d.id)
    return this.deps.receivingRecipients(ids)
  }

  /** "Set up receiving" (Setup › Account): provisions at Amazon, then syncs the rules. The outcome is stored. */
  async setupReceiving(origin: string) {
    if ((await this.deps.owlery.mode()) === 'managed') {
      throw new EmailPlatformError('eigenEnterprise Mail sets up receiving itself. Turn on receiving for a domain instead.')
    }
    return this.deps.receiving.setup(origin, await this.receivingRecipients())
  }

  /**
   * Brings the receipt rules in line with the mailboxes. Returns Amazon's
   * reason in plain words when that failed (also stored on the receiving
   * state), null when the rules match.
   */
  async syncReceiving(): Promise<string | null> {
    // Managed mode: os keeps exact-address routing; the receipt rule is the control plane's (D7).
    if ((await this.deps.owlery.mode()) === 'managed') return null
    try {
      await this.deps.receiving.syncRules(await this.receivingRecipients())
      return null
    } catch (err) {
      if (err instanceof ReceivingSetupError) return err.message
      throw err
    }
  }

  /**
   * "Receive mail on this domain". On: only for a verified domain; the first
   * one also provisions receiving at Amazon. Off: its addresses leave the
   * rules (SES then blocks mail to them); the owner restores the old MX.
   */
  async setDomainReceiving(id: string, on: boolean, origin: string): Promise<DomainReceivingResult> {
    const d = await this.deps.store.getDomain(id)
    if (!d) throw new EmailPlatformError('That domain does not exist (any more).')
    if (on && d.status !== 'SUCCESS') {
      throw new EmailPlatformError(`${d.name} is not verified yet. Finish its DNS records first, then turn on receiving.`)
    }
    const row = await this.deps.store.updateDomain(id, { receiving: on })
    // Managed mode (D7): the control plane's rule follows report.mail.domains; only the flag (and its MX record) here.
    if ((await this.deps.owlery.mode()) === 'managed') return { domain: await this.view(row), receivingError: null }
    const state = await this.deps.receiving.state()
    let receivingError: string | null
    if (on && (!state || state.receivingStatus === 'not_set_up' || state.receivingStatus === 'failed')) {
      const out = await this.setupReceiving(origin)
      receivingError = out.receivingStatus === 'failed' ? out.receivingError : null
    } else {
      receivingError = await this.syncReceiving()
    }
    return { domain: await this.view(row), receivingError }
  }

  // ─── senders ───────────────────────────────────────────────────────────────

  async listSenders() {
    const { settings } = await this.deps.owlery.ses()
    const rows = await this.deps.store.listSenders()
    const def = settings.emailFrom.toLowerCase()
    const list = rows.map((r) => ({ ...r, isDefault: r.address === def }))
    // The default sender saved during setup is always listed, even before it has a row (managed mode may have none yet).
    if (def !== '' && !list.some((r) => r.isDefault)) {
      list.unshift({
        id: '',
        address: def,
        displayName: null,
        domainId: null,
        createdBy: 'setup',
        createdAt: new Date(0),
        domainName: null,
        domainStatus: null,
        isDefault: true,
      })
    }
    return list
  }

  /** A named from-address on a verified domain (or an address Amazon verified on its own). */
  async addSender(input: { address: string; displayName: string | null }, createdBy: string) {
    const address = normalizeEmail(input.address)
    if (!ADDRESS.test(address)) throw new EmailPlatformError('Enter a plain email address, like hello@yourcompany.com.')
    const domainName = address.slice(address.lastIndexOf('@') + 1)
    const domain = await this.deps.store.getDomainByName(domainName)
    const displayName = input.displayName?.trim() || null
    if (domain) {
      if (domain.status !== 'SUCCESS') {
        throw new EmailPlatformError(`${domainName} is not verified yet. Finish its DNS records first, then add the sender.`)
      }
      const sender = await this.deps.store.upsertSender({ address, displayName, domainId: domain.id, createdBy })
      // Managed mode: the first sender becomes the default, so sign-in codes have an address to go out from.
      const { settings } = await this.deps.owlery.ses()
      if (settings.mode === 'managed' && settings.emailFrom === '') await this.deps.owlery.setDefaultSender(address, createdBy)
      return sender
    }
    if ((await this.deps.owlery.mode()) === 'managed') {
      throw new EmailPlatformError(
        `With eigenEnterprise Mail, mail goes out only from the company’s own domains. Add ${domainName} under Email › Setup first, then add ${address} here.`,
      )
    }
    if (!(await this.deps.owlery.senderVerified(address))) {
      throw new EmailPlatformError(`Add ${domainName} under Setup › Account and verify it first, then add ${address} here.`)
    }
    return this.deps.store.upsertSender({ address, displayName, domainId: null, createdBy })
  }

  async deleteSender(id: string): Promise<void> {
    const sender = await this.deps.store.getSender(id)
    if (!sender) return
    const { settings } = await this.deps.owlery.ses()
    if (sender.address === settings.emailFrom.toLowerCase()) {
      throw new EmailPlatformError('This is the default sender. Make another sender the default first.')
    }
    await this.deps.store.deleteSender(id)
  }

  async setDefaultSender(id: string, updatedBy: string): Promise<void> {
    const sender = await this.deps.store.getSender(id)
    if (!sender) throw new EmailPlatformError('That sender does not exist (any more).')
    const check = await this.deps.store.checkSender(sender.address)
    if (!check.ok) throw new EmailPlatformError(check.reason)
    // The setup's default sender has no row yet: keep it listed after the switch.
    const { settings } = await this.deps.owlery.ses()
    const previous = settings.emailFrom.toLowerCase()
    if (previous !== sender.address && !(await this.deps.store.getSenderByAddress(previous))) {
      const domain = await this.deps.store.getDomainByName(previous.slice(previous.lastIndexOf('@') + 1))
      await this.deps.store.upsertSender({ address: previous, displayName: null, domainId: domain?.id ?? null, createdBy: 'setup' })
    }
    await this.deps.owlery.setDefaultSender(sender.address, updatedBy)
  }

  // ─── suppressions ──────────────────────────────────────────────────────────

  async suppress(email: string, by: string) {
    const address = normalizeEmail(email)
    if (!ADDRESS.test(address)) throw new EmailPlatformError('Enter a plain email address.')
    return this.deps.store.addSuppression(address, 'MANUAL', `human:${by}`)
  }

  /**
   * Many addresses on the list at once (a pasted list or a file, Owlery's addMultipleSuppressions): every
   * line must be a plain address, or nothing is added and the bad lines are named.
   */
  async suppressMany(emails: readonly string[], by: string): Promise<{ added: number; alreadyListed: number }> {
    const addresses = [...new Set(emails.map(normalizeEmail).filter((e) => e.length > 0))]
    if (addresses.length === 0) throw new EmailPlatformError('Enter at least one address.')
    if (addresses.length > 10_000) throw new EmailPlatformError('At most 10,000 addresses at once.')
    const bad = addresses.filter((a) => !ADDRESS.test(a))
    if (bad.length > 0) {
      throw new EmailPlatformError(`These are not plain email addresses: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}.`)
    }
    const added = await this.deps.store.addSuppressions(addresses, 'MANUAL', `human:${by}`)
    return { added, alreadyListed: addresses.length - added }
  }

  /** Which of these addresses the company never mails (Owlery's checkMultipleEmails). */
  async checkSuppressed(emails: readonly string[]): Promise<Record<string, boolean>> {
    const listed = await this.deps.store.suppressedAmong([...emails])
    return Object.fromEntries(emails.map((e) => [e, listed.has(normalizeEmail(e))]))
  }

  /** Removes it here and from Amazon's own account-level list (both, or a plain error). */
  async unsuppress(email: string): Promise<void> {
    const address = normalizeEmail(email)
    const { ses, settings } = await this.deps.owlery.ses()
    try {
      // Managed mode: the tenant's own suppression list (D2).
      await ses.removeFromAccountSuppression(address, settings.tenant ?? undefined)
    } catch (err) {
      throw new EmailPlatformError(`Amazon still blocks ${address}: ${describeSesError(err)}`)
    }
    await this.deps.store.removeSuppression(address)
  }

  /** Moves a scheduled send to another time (Owlery's updateEmail; API v1 PATCH /emails/:id). */
  async rescheduleScheduled(messageId: string, at: Date): Promise<void> {
    const m = await this.deps.store.getMessage(messageId)
    if (!m) throw new EmailPlatformError('That mail does not exist (any more).')
    if (m.status !== 'scheduled') throw new EmailPlatformError('Only a scheduled mail can be moved; this one was already handled.')
    if (Number.isNaN(at.getTime())) throw new EmailPlatformError('That is not a time.')
    if (at.getTime() - this.now().getTime() > 30 * 24 * 60 * 60 * 1000) throw new EmailPlatformError('A mail can be scheduled at most 30 days ahead.')
    await this.deps.store.cancelJobs(`send:${m.id}`)
    await this.deps.store.updateMessage(m.id, { scheduledAt: at })
    await this.deps.store.addEvent(m.id, 'scheduled', { at: at.toISOString(), moved: true })
    // The dedupe key is unique among pending jobs only, so the cancelled one leaves it free (cancelScheduled finds this one).
    await this.deps.store.enqueueJob(SEND_SCHEDULED_JOB, { messageId: m.id }, at, `send:${m.id}`)
  }

  /** Cancels a scheduled send before its job runs. */
  async cancelScheduled(messageId: string): Promise<void> {
    const m = await this.deps.store.getMessage(messageId)
    if (!m) throw new EmailPlatformError('That mail does not exist (any more).')
    if (m.status !== 'scheduled') throw new EmailPlatformError('Only a scheduled mail can be cancelled; this one was already handled.')
    await this.deps.store.cancelJobs(`send:${m.id}`)
    await this.deps.store.updateMessage(m.id, { status: 'cancelled' })
    await this.deps.store.addEvent(m.id, 'cancelled', null)
  }

  // ─── SES delivery events ───────────────────────────────────────────────────

  /**
   * Applies one SES event to the log: the status only moves forward, the
   * timeline gets the event (first open/click only), permanent bounces and
   * complaints suppress the recipient. Unknown messages (another install
   * sharing the topic) are ignored.
   */
  async applySesEvent(raw: unknown): Promise<{ applied: boolean }> {
    const e = parseSesEvent(raw)
    if (!e) return { applied: false }
    let message = await this.deps.store.findMessageBySesId(e.sesMessageId)
    if (!message && e.logId) {
      message = await this.deps.store.getMessage(e.logId)
      if (message && !message.sesMessageId) {
        message = await this.deps.store.updateMessage(message.id, { sesMessageId: e.sesMessageId })
      }
    }
    if (!message) {
      // Webmail (S5): no log row by design (a mailbox is private); bounces and complaints still suppress
      // and still count for the reputation, as one slice with no sender.
      if (!e.webmail) return { applied: false }
      if (e.reputation) {
        await this.deps.store.recordReputation({ ...e.reputation, sesMessageId: e.sesMessageId, origin: 'webmail', sender: null, ref: null, occurredAt: e.occurredAt })
      }
      for (const s of e.suppress) await this.deps.store.addSuppression(s.email, s.reason, WEBMAIL_SUPPRESSION_SOURCE)
      return { applied: true }
    }
    if (e.reputation) {
      await this.deps.store.recordReputation({
        ...e.reputation,
        sesMessageId: e.sesMessageId,
        origin: message.source,
        sender: message.fromAddress,
        ref: sendRef({ flowId: message.flowId, campaignId: message.campaignId, apiKey: message.apiKeyId ? { id: message.apiKeyId } : null }),
        occurredAt: e.occurredAt,
      })
    }

    if (isRepeatableEngagement(e.status) && (await this.deps.store.hasEvent(message.id, e.status))) {
      return { applied: true }
    }
    const status = nextStatus(message.status as MessageStatus, e.status)
    if (status !== message.status) message = await this.deps.store.updateMessage(message.id, { status })
    await this.deps.store.addEvent(message.id, e.status, e.detail, e.occurredAt)
    for (const s of e.suppress) await this.deps.store.addSuppression(s.email, s.reason, message.id)
    for (const listener of this.eventListeners) await listener(e, message)
    return { applied: true }
  }

  /**
   * A verified SNS message for our topic: confirm the subscription, record an
   * unsubscribe, or apply the SES event inside a notification.
   */
  async handleSnsMessage(m: SnsMessage): Promise<{ status: number; body: Record<string, unknown> }> {
    // Managed mode: the events topic is EE_MAIL_EVENTS_TOPIC_ARN (D9), carried in the synthesized settings.
    const settings = await this.deps.owlery.settings()
    if (!settings?.eventsTopicArn || settings.eventsTopicArn !== m.TopicArn) {
      return { status: 403, body: { error: 'This SNS topic does not belong to this company.' } }
    }
    if (m.Type === 'SubscriptionConfirmation') {
      if (!m.SubscribeURL || !isSnsUrl(m.SubscribeURL)) return { status: 400, body: { error: 'SubscribeURL is not an SNS address.' } }
      const res = await this.deps.fetch(m.SubscribeURL, { redirect: 'error' })
      if (!res.ok) {
        await this.deps.owlery.markEvents({ eventsStatus: 'failed', eventsError: `Amazon SNS refused the confirmation (HTTP ${res.status}).` })
        return { status: 502, body: { error: 'confirmation failed' } }
      }
      await this.deps.owlery.markEvents({ eventsStatus: 'ready', eventsError: null })
      return { status: 200, body: { ok: true, confirmed: true } }
    }
    if (m.Type === 'UnsubscribeConfirmation') {
      await this.deps.owlery.markEvents({
        eventsStatus: 'failed',
        eventsError: 'The SNS subscription was removed at Amazon. Press "Set up again".',
      })
      return { status: 200, body: { ok: true } }
    }
    let event: unknown
    try {
      event = JSON.parse(m.Message)
    } catch {
      return { status: 400, body: { error: 'The notification is not an SES event.' } }
    }
    try {
      const out = await this.applySesEvent(event)
      return { status: 200, body: { ok: true, applied: out.applied } }
    } catch (err) {
      if (err instanceof Error && err.name === 'ZodError') return { status: 400, body: { error: 'The notification is not an SES event.' } }
      throw err
    }
  }

  // ─── background work (the global job-queue tick) ──────────────────────────

  /** Re-checks domains still waiting on DNS (cadence: verification.dueForCheck). */
  async refreshDueDomains(): Promise<number> {
    // Settings, not isConfigured: managed mode checks domains before it has a default sender.
    if (!(await this.deps.owlery.settings())) return 0
    const now = this.now()
    let n = 0
    for (const d of await this.deps.store.verifyingDomains()) {
      if (!dueForCheck(d, now)) continue
      try {
        await this.refreshDomain(d.id)
        n += 1
      } catch (err) {
        console.error('[email] domain re-check failed', { domain: d.name, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return n
  }

  async runJobs(limit = 20): Promise<{ done: number; failed: number }> {
    let done = 0
    let failed = 0
    for (const job of await this.deps.store.claimDueJobs(limit, this.now())) {
      const handler = this.handlers.get(job.kind)
      try {
        if (!handler) throw new Error(`no handler for email job kind "${job.kind}"`)
        await handler(job)
        await this.deps.store.finishJob(job.id)
        done += 1
      } catch (err) {
        const message = err instanceof MailSetupError ? err.message : err instanceof Error ? err.message : String(err)
        console.error('[email] job failed', { kind: job.kind, id: job.id, attempt: job.attempts, error: message })
        await this.deps.store.failJob(job, message, this.now())
        failed += 1
      }
    }
    return { done, failed }
  }

  /** One pass of the module's background work. */
  async tick(): Promise<{
    domains: number
    jobs: { done: number; failed: number }
    reputationChecked: boolean
    campaigns: { started: number; sent: number; finished: number } | { error: string }
  }> {
    const domains = await this.refreshDueDomains()
    let reputationChecked = false
    try {
      reputationChecked = await this.reputation.checkIfDue()
    } catch (err) {
      // The hourly record is not worth blocking the jobs for; the next tick tries again.
      console.error('[email] reputation check failed', { error: err instanceof Error ? err.message : String(err) })
    }
    for (const step of this.tickSteps) {
      try {
        await step.run()
      } catch (err) {
        console.error(`[email] ${step.name} failed`, { error: err instanceof Error ? err.message : String(err) })
      }
    }
    // A paused queue runs nothing: due jobs and campaign batches wait (and stay due) until an admin resumes it.
    const paused = this.jobsPaused ? await this.jobsPaused() : false
    const jobs = paused ? { done: 0, failed: 0 } : await this.runJobs()
    // Campaign batches last: the scheduled sends and flow steps above are never held up by a big send.
    let campaigns: { started: number; sent: number; finished: number } | { error: string }
    if (paused) {
      campaigns = { started: 0, sent: 0, finished: 0 }
    } else {
      try {
        campaigns = await this.campaigns.tick()
      } catch (err) {
        // The batch's lease runs out and the next pass settles and resumes it (CampaignService.runBatch).
        const error = err instanceof Error ? err.message : String(err)
        console.error('[email] campaign send failed', { error })
        campaigns = { error }
      }
    }
    return { domains, jobs, reputationChecked, campaigns }
  }
}

const visualSetList = z.array(
  z
    .object({
      status: z.string(),
      cssVars: z.record(z.string(), z.string()),
      /** The set's design system: only what the email's frame takes from it is read here. */
      design: z.object({ email: z.object({ background: z.string().optional() }).passthrough() }).passthrough().nullish(),
    })
    .passthrough(),
)

/** The email module's own principal for the kernel reads it makes off-request (brand tokens). */
const EMAIL_SERVICE_CTX = {
  principal: { id: 'service:email', kind: 'service' as const, roles: ['agent'] },
  requestId: 'email-platform',
}

/** This server's public origin (ORIGIN): email links and the public address of mail assets. */
export function liveOrigin(): string {
  const origin = env.ORIGIN?.trim()
  if (!origin) throw new Error('ORIGIN is not set: email links (unsubscribe, confirm, images) need the public address of this server')
  return origin.replace(/\/+$/, '')
}

/** The company's Brand as email tokens (the active visual set, else the app's own style), before Marketing mail's design values. */
export async function liveBaseBrand(): Promise<EmailBrand> {
  const [{ appKernel }, { foundingCompanyName }] = await Promise.all([
    import('$lib/server/boot'),
    import('$lib/server/overview/sources'),
  ])
  const kernel = await appKernel()
  // The brand module owns the visual sets; email reads them through the kernel (module boundary).
  // A switched-off brand module means no brand style is active for the company.
  let cssVars: Record<string, string> | null = null
  let around: string | undefined
  if ((await kernel.activations.get('brand')) === true) {
    const sets = visualSetList.parse(await kernel.registry.execute('brand.visual_set_list', {}, EMAIL_SERVICE_CTX))
    const active = sets.find((set) => set.status === 'active')
    cssVars = active?.cssVars ?? null
    around = active?.design?.email.background
  }
  // The colour around an email may be its own (Brand › Design system › Details).
  return emailBrandFromCssVars(cssVars && around ? { ...cssVars, '--background': around } : cssVars, await foundingCompanyName())
}

/** The files of the brand's fonts for a mail: the email asset library's own, else the design system's, else the box's copies. */
async function liveEmailFonts(tokens: Record<string, string>) {
  const [{ brandFontCache }, { fontSlug }, { defaultMailDesignStore }] = await Promise.all([
    import('$lib/server/brand-theme/font-cache'),
    import('$lib/brand-theme/font-face'),
    import('./design/store'),
  ])
  const cache = brandFontCache()
  const assets = (await defaultMailDesignStore().listAssets()).filter((a) => a.kind === 'font')
  const { appKernel } = await import('$lib/server/boot')
  const kernel = await appKernel()
  const ofBrand = async (families: string[]) => {
    if ((await kernel.activations.get('brand')) !== true || !kernel.registry.get('brand.design_asset_list')) return []
    return readBrandFonts(families, {
      run: (tool, input) => kernel.registry.execute(tool, input, EMAIL_SERVICE_CTX),
      kept: async (name) => {
        const a = assets.find((x) => x.name === name)
        return a ? mailAssetPath(a.id) : null
      },
      keep: (file) => keepForBrand('font', file),
    })
  }
  return loadEmailFonts(
    tokens,
    { ensure: (f) => cache.ensure(f), recentlyFailed: (f) => cache.recentlyFailed(f), slug: fontSlug },
    assets.map((a) => ({ name: a.name, path: mailAssetPath(a.id), mime: a.mime })),
    ofBrand,
  )
}

/** A file of the design system in the email asset library (the same bytes once); its path in an email. */
async function keepForBrand(kind: 'image' | 'font', { name, mime, bytes }: { name: string; mime: string; bytes: Uint8Array }): Promise<string> {
  const { mailDesign } = await import('./design/live')
  const asset = await mailDesign().uploadAsset({ kind, name, filename: `${name}.${mime.split('/')[1]}`, bytes }, EMAIL_SERVICE_CTX.principal.id)
  return asset.path
}

/** The company's design system for emails (design/brand-email.ts), its pictures kept in the email asset library. */
export async function liveBrandEmail(): Promise<BrandEmail | null> {
  const { appKernel } = await import('$lib/server/boot')
  const kernel = await appKernel()
  return readBrandEmail({
    // Without a design system of its own (or with a Brand module from before it) a company keeps the studio's sections.
    available: async () => {
      if ((await kernel.activations.get('brand')) !== true || !kernel.registry.get('brand.design_asset_get')) return false
      const sets = visualSetList.parse(await kernel.registry.execute('brand.visual_set_list', {}, EMAIL_SERVICE_CTX))
      return sets.some((set) => set.status === 'active' && !!set.design)
    },
    run: (tool, input) => kernel.registry.execute(tool, input, EMAIL_SERVICE_CTX),
    keep: (file) => keepForBrand('image', { ...file, name: `Brand: ${file.name}` }),
  })
}

const host = globalThis as { __eeEmailPlatform?: EmailPlatform; __eeMailWebhooks?: WebhookService }

/** The process-wide outbound webhook service over the Postgres store (sealing key from TENANT_MASTER_KEY). */
export function mailWebhooks(): WebhookService {
  if (!host.__eeMailWebhooks) {
    host.__eeMailWebhooks = new WebhookService({
      store: new DbWebhookStore(async () => {
        const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
        return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
      }),
      key: () => {
        const master = env.TENANT_MASTER_KEY
        if (!master) throw new Error('TENANT_MASTER_KEY is required to seal and unseal webhook signing secrets')
        return webhookSealKey(master)
      },
      senderDomains: async () => (await defaultEmailStore().listDomains()).map((d) => d.name),
      fetch,
    })
  }
  return host.__eeMailWebhooks
}

/** The process-wide email platform over the Owlery service and the Postgres store. */
export function emailPlatform(): EmailPlatform {
  if (!host.__eeEmailPlatform) {
    const platform = new EmailPlatform({
      owlery: owleryService(),
      store: defaultEmailStore(),
      resolveTxt,
      resolveMx,
      receiving: receivingService(),
      receivingRecipients: async (domainIds) => {
        const [{ inboxDeps }, { receivingRecipients }] = await Promise.all([
          import('../inbox/live'),
          import('../inbox/receiving-addresses'),
        ])
        return receivingRecipients((await inboxDeps()).store, domainIds)
      },
      fetch,
      db: async () => {
        const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
        return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
      },
      emit: async (type, payload, principalId) => {
        const [{ appKernel }, { emitKernelEvent }, { moduleSource }] = await Promise.all([
          import('$lib/server/boot'),
          import('$lib/kernel/events'),
          import('$lib/kernel/cloudevents'),
        ])
        const kernel = await appKernel()
        await emitKernelEvent(kernel.eventSink, { type, payload, source: moduleSource('email'), ...(principalId ? { principalId } : {}) })
      },
      origin: liveOrigin,
      // The Brand, with Marketing mail › Design's email values on top (design/service.ts).
      brand: async () => {
        const { defaultMailDesignStore } = await import('./design/store')
        const [base, design] = await Promise.all([liveBaseBrand(), defaultMailDesignStore().getDesign()])
        const brand = withEmailDesign(base, design?.tokens ?? {})
        // The app's own style names no brand font; a brand's (or a font set for email) travels with the mail.
        return brand.source === 'app_default' && !brand.emailDesign?.some((t) => t === 'font' || t === 'headingFont') ? brand : { ...brand, fonts: await liveEmailFonts(brand.tokens) }
      },
      logo: async () => {
        const { defaultMailDesignStore } = await import('./design/store')
        const logo = (await defaultMailDesignStore().listAssets()).find((a) => a.kind === 'logo')
        return logo ? { path: mailAssetPath(logo.id), name: logo.name } : null
      },
      brandEmail: liveBrandEmail,
    })
    // Outbound webhooks (Owlery's webhook-service): deliveries are mail_jobs; the outbox drains on every tick.
    const webhooks = mailWebhooks()
    platform.registerJob(WEBHOOK_DISPATCH_JOB, (job) => webhooks.processCall(job))
    platform.registerTickStep('webhooks', () => webhooks.tick())
    // The queue's heartbeat and an admin's pause (Owlery's worker status and control).
    const analytics = mailAnalytics()
    platform.registerTickStep('queue heartbeat', () => analytics.beat(process.pid))
    platform.pauseJobsWhen(() => analytics.isPaused())
    host.__eeEmailPlatform = platform
  }
  return host.__eeEmailPlatform
}
