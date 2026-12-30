import { fact, wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import type { OwleryService } from '../../owlery/service'
import type { AudienceService, ContactRow } from '../flows/service'
import type { ParsedSesEvent } from '../ses-events'
import type { EmailStore, MessageRow, TemplateRow } from '../store'
import type { TemplateService } from '../templates/service'
import type { CampaignEmit } from './events'
import { m } from '$lib/paraglide/messages.js'
import { and, asc, count, desc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import {
  mailCampaignLists,
  mailCampaignRecipients,
  mailCampaigns,
  type CampaignOrigin,
  type CampaignStatus,
  type RecipientStatus,
} from '$lib/server/db/email-campaigns.schema'
import { mailContactLists, mailContacts } from '$lib/server/db/email-contacts.schema'
import { mailMessages } from '$lib/server/db/email.schema'
import { MailNotConfiguredError, MailSetupError } from '$lib/server/mail/company-mail'
import { ReputationHoldError } from '../../owlery/service'
import { awsErrorCode } from '../../owlery/ses'
import { normalizeEmail } from '../suppression'
import { TemplateError, TemplateRenderError } from '../templates/service'
import { hasUnsubscribeLink, previewCampaignMail, renderCampaignMail, subjectVariables, type CampaignContent } from './render'

/**
 * Campaigns (Owlery's campaign service, email-queue service and limits, on eigenEnterprise's platform):
 * one email — a saved template in any format — sent once to everyone subscribed on one or more lists,
 * now or at a set time.
 *
 * Sending runs on the email module's background tick (no second process). When a campaign's time has
 * come its audience is fixed in one statement (mail_campaign_recipients, unique per address: nobody
 * gets it twice, an address on two lists once), then batches go out through the one send path
 * (OwleryService.send: sender check, suppression list, reputation gate, the sent-mail log) at most
 * `sendRate` mails a second, `batchSize` per batch, `batchWindowMinutes` apart. Right before each
 * mail the recipient is looked up again: whoever unsubscribed (or was removed, or is still waiting to
 * confirm a double opt-in) since the send started is skipped.
 *
 * Restarts: a batch holds the campaign's lease (lease_until). A server that dies mid-batch leaves the
 * lease to run out; the next tick takes it and first settles the recipients that were being sent
 * from the sent-mail log (campaign_id + address): handed to Amazon → sent; in the log but never
 * confirmed by Amazon → failed, never sent again (a second copy is worse than a missing one; Amazon's
 * own Send event still marks it sent if it went out); not in the log → sent now.
 *
 * Stats come from SES events (EmailPlatform.onSesEvent → applyEvent): the first time each mail was
 * delivered, opened, clicked (not the unsubscribe link), bounced, complained; unsubscribes through
 * the campaign's own link (recordUnsubscribe).
 */

export class CampaignError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CampaignError'
  }
}

/** The campaign id names no campaign (the API answers 404). */
export class CampaignNotFoundError extends CampaignError {
  constructor() {
    super('That campaign does not exist (any more).')
    this.name = 'CampaignNotFoundError'
  }
}

export type CampaignRow = typeof mailCampaigns.$inferSelect
export type RecipientRow = typeof mailCampaignRecipients.$inferSelect

export type CampaignStats = {
  /** Addresses the send reaches (fixed when it starts); before that, those subscribed right now. */
  total: number
  pending: number
  sent: number
  delivered: number
  opened: number
  clicked: number
  bounced: number
  hardBounced: number
  complained: number
  unsubscribed: number
  suppressed: number
  skipped: number
  failed: number
}

export type CampaignView = CampaignRow & {
  lists: { id: string; name: string }[]
  templateName: string | null
  stats: CampaignStats
}

export type CampaignDraft = {
  name: string
  templateId: string | null
  listIds: string[]
  fromAddress: string | null
  replyTo: string | null
  subject: string | null
  preheader: string | null
  batchSize: number
  batchWindowMinutes: number
  sendRate: number
}

export type CampaignDeps = {
  db: DbHandle
  owlery: Pick<OwleryService, 'send'>
  templates: Pick<TemplateService, 'getTemplate' | 'getLayout' | 'brand' | 'variablesOf'>
  audience: Pick<AudienceService, 'unsubscribeUrl' | 'oneClickUrl' | 'contactByToken'>
  store: Pick<EmailStore, 'checkSender'>
  emit: CampaignEmit
  /** This server's public origin (an unsubscribe-link click is not counted as a click). */
  origin: () => string
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
}

/** How long one batch may hold a campaign; well above the tick's sending budget. */
export const CAMPAIGN_LEASE_MS = 5 * 60_000
/** How long the background tick sends campaign mail per pass (the tick runs every minute). */
export const CAMPAIGN_TICK_BUDGET_MS = 40_000
/** After this many mails in a row could not be sent, the campaign pauses itself with the reason. */
export const MAX_CONSECUTIVE_FAILURES = 10
/** Amazon asked us to slow down: the next batch waits this long. */
export const THROTTLE_BACKOFF_MS = 60_000
/** Amazon's error codes for "too fast / over the quota" (structured codes, never message text). */
const THROTTLING_CODES = new Set(['ThrottlingException', 'TooManyRequestsException', 'LimitExceededException', 'Throttling'])

export const CAMPAIGN_LIMITS = {
  batchSize: { min: 1, max: 10_000, default: 500 },
  batchWindowMinutes: { min: 0, max: 1440, default: 0 },
  sendRate: { min: 1, max: 100, default: 10 },
} as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+$/
const EDITABLE: readonly CampaignStatus[] = ['draft', 'scheduled', 'paused']
const INTERRUPTED =
  'The server stopped while this mail was being handed to Amazon SES. It is not sent again, so nobody gets it twice; if Amazon accepted it, its delivery events still arrive.'

function emptyStats(total = 0): CampaignStats {
  return { total, pending: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, hardBounced: 0, complained: 0, unsubscribed: 0, suppressed: 0, skipped: 0, failed: 0 }
}

function bounded(name: string, value: number | undefined, limits: { min: number; max: number; default: number }): number {
  const v = value ?? limits.default
  if (!Number.isInteger(v) || v < limits.min || v > limits.max) {
    throw new CampaignError(m.email_campaign_err_bounded({ name, min: limits.min, max: limits.max }))
  }
  return v
}

export class CampaignService {
  constructor(private readonly deps: CampaignDeps) {}

  private async db(): Promise<AppDatabase> {
    return typeof this.deps.db === 'function' ? await this.deps.db() : this.deps.db
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve()
    return this.deps.sleep ? this.deps.sleep(ms) : new Promise((resolve) => setTimeout(resolve, ms))
  }

  // ─── reads ─────────────────────────────────────────────────────────────────

  async getRow(id: string): Promise<CampaignRow> {
    if (!UUID.test(id)) throw new CampaignNotFoundError()
    const [row] = await (await this.db()).select().from(mailCampaigns).where(eq(mailCampaigns.id, id)).limit(1)
    if (!row) throw new CampaignNotFoundError()
    return row
  }

  /** The campaign's lists, in the order they were chosen. */
  async listsOf(id: string): Promise<{ id: string; name: string }[]> {
    return (await this.db())
      .select({ id: mailContactLists.id, name: mailContactLists.name })
      .from(mailCampaignLists)
      .innerJoin(mailContactLists, eq(mailCampaignLists.listId, mailContactLists.id))
      .where(eq(mailCampaignLists.campaignId, id))
      .orderBy(asc(mailCampaignLists.position))
  }

  /** How many different addresses are subscribed on the campaign's lists right now. */
  async audienceSize(id: string): Promise<number> {
    const [row] = await (await this.db())
      .select({ n: sql<number>`count(distinct ${mailContacts.email})::int` })
      .from(mailContacts)
      .innerJoin(mailCampaignLists, eq(mailCampaignLists.listId, mailContacts.listId))
      .where(and(eq(mailCampaignLists.campaignId, id), eq(mailContacts.status, 'subscribed')))
    return row?.n ?? 0
  }

  /** How many different addresses are subscribed on these lists right now (somebody on two lists counts once). */
  async audienceOf(listIds: string[]): Promise<number> {
    if (listIds.length === 0) return 0
    if (listIds.some((id) => !UUID.test(id))) throw new CampaignError(m.email_campaign_err_list_gone())
    const [row] = await (await this.db())
      .select({ n: sql<number>`count(distinct ${mailContacts.email})::int` })
      .from(mailContacts)
      .where(and(inArray(mailContacts.listId, listIds), eq(mailContacts.status, 'subscribed')))
    return row?.n ?? 0
  }

  /** Every email's campaigns, by their status. */
  async uses(): Promise<Map<string, CampaignStatus[]>> {
    const rows = await (await this.db()).select({ templateId: mailCampaigns.templateId, status: mailCampaigns.status }).from(mailCampaigns)
    const out = new Map<string, CampaignStatus[]>()
    for (const r of rows) if (r.templateId) out.set(r.templateId, [...(out.get(r.templateId) ?? []), r.status])
    return out
  }

  private async statsOf(ids: string[]): Promise<Map<string, CampaignStats>> {
    if (ids.length === 0) return new Map()
    const r = mailCampaignRecipients
    const rows = await (await this.db())
      .select({
        campaignId: r.campaignId,
        total: count(),
        pending: sql<number>`count(*) filter (where ${r.status} in ('pending', 'sending'))::int`,
        sent: count(r.sentAt),
        delivered: count(r.deliveredAt),
        opened: count(r.openedAt),
        clicked: count(r.clickedAt),
        bounced: count(r.bouncedAt),
        hardBounced: sql<number>`count(*) filter (where ${r.hardBounced})::int`,
        complained: count(r.complainedAt),
        unsubscribed: count(r.unsubscribedAt),
        suppressed: sql<number>`count(*) filter (where ${r.status} = 'suppressed')::int`,
        skipped: sql<number>`count(*) filter (where ${r.status} = 'skipped')::int`,
        failed: sql<number>`count(*) filter (where ${r.status} = 'failed')::int`,
      })
      .from(r)
      .where(inArray(r.campaignId, ids))
      .groupBy(r.campaignId)
    return new Map(rows.map(({ campaignId, ...s }) => [campaignId, s]))
  }

  private async view(row: CampaignRow, stats: CampaignStats | undefined): Promise<CampaignView> {
    const lists = await this.listsOf(row.id)
    let templateName: string | null = null
    if (row.templateId) {
      try {
        templateName = (await this.deps.templates.getTemplate(row.templateId)).name
      } catch (err) {
        if (!(err instanceof TemplateError)) throw err
      }
    }
    // Before the send starts the audience is who is subscribed now; afterwards, who the send reaches.
    const s = row.startedAt ? (stats ?? emptyStats()) : emptyStats(await this.audienceSize(row.id))
    return { ...row, lists, templateName, stats: s }
  }

  async get(id: string): Promise<CampaignView> {
    const row = await this.getRow(id)
    return this.view(row, (await this.statsOf([row.id])).get(row.id))
  }

  /** Newest first; `before` is the createdAt of the last campaign on the previous page. */
  async list(opts: { limit?: number; before?: Date } = {}): Promise<CampaignView[]> {
    const rows = await (await this.db())
      .select()
      .from(mailCampaigns)
      .where(opts.before ? lt(mailCampaigns.createdAt, opts.before) : undefined)
      .orderBy(desc(mailCampaigns.createdAt))
      .limit(opts.limit ?? 50)
    const stats = await this.statsOf(rows.map((r) => r.id))
    return Promise.all(rows.map((r) => this.view(r, stats.get(r.id))))
  }

  /** The per-recipient delivery records (Owlery's campaign emails), newest change first. */
  async recipients(id: string, opts: { status?: RecipientStatus; limit?: number; before?: Date } = {}): Promise<RecipientRow[]> {
    await this.getRow(id)
    const r = mailCampaignRecipients
    return (await this.db())
      .select()
      .from(r)
      .where(and(eq(r.campaignId, id), opts.status ? eq(r.status, opts.status) : undefined, opts.before ? lt(r.updatedAt, opts.before) : undefined))
      .orderBy(desc(r.updatedAt), asc(r.email))
      .limit(opts.limit ?? 100)
  }

  // ─── changes ───────────────────────────────────────────────────────────────

  private async checkDraft(d: CampaignDraft): Promise<CampaignDraft> {
    const name = d.name.trim()
    if (!name) throw new CampaignError(m.email_campaign_err_name_missing())
    if (name.length > 200) throw new CampaignError(m.email_campaign_err_name_too_long())
    if (d.templateId) {
      if (!UUID.test(d.templateId)) throw new CampaignError(m.email_campaign_err_email_gone())
      try {
        await this.deps.templates.getTemplate(d.templateId)
      } catch (err) {
        if (err instanceof TemplateError) throw new CampaignError(m.email_campaign_err_email_gone())
        throw err
      }
    }
    const listIds = [...new Set(d.listIds)]
    if (listIds.some((id) => !UUID.test(id))) throw new CampaignError(m.email_campaign_err_list_gone())
    if (listIds.length > 0) {
      const found = await (await this.db())
        .select({ id: mailContactLists.id })
        .from(mailContactLists)
        .where(inArray(mailContactLists.id, listIds))
      if (found.length !== listIds.length) throw new CampaignError(m.email_campaign_err_list_gone())
    }
    const fromAddress = d.fromAddress?.trim() ? normalizeEmail(d.fromAddress) : null
    if (fromAddress) {
      const check = await this.deps.store.checkSender(fromAddress)
      if (!check.ok) throw new CampaignError(check.reason)
    }
    const replyTo = d.replyTo?.trim() ? d.replyTo.trim() : null
    if (replyTo && !ADDRESS.test(replyTo)) throw new CampaignError(m.email_campaign_err_reply_to_invalid({ address: replyTo }))
    const subject = d.subject?.trim() ? d.subject.trim() : null
    if (subject && subject.length > 998) throw new CampaignError(m.email_campaign_err_subject_too_long())
    const preheader = d.preheader?.trim() ? d.preheader.trim() : null
    if (preheader && preheader.length > 500) throw new CampaignError(m.email_campaign_err_preheader_too_long())
    return {
      name,
      templateId: d.templateId || null,
      listIds,
      fromAddress,
      replyTo,
      subject,
      preheader,
      batchSize: bounded(m.email_campaign_err_field_batch_size(), d.batchSize, CAMPAIGN_LIMITS.batchSize),
      batchWindowMinutes: bounded(m.email_campaign_err_field_batch_window(), d.batchWindowMinutes, CAMPAIGN_LIMITS.batchWindowMinutes),
      sendRate: bounded(m.email_campaign_err_field_send_rate(), d.sendRate, CAMPAIGN_LIMITS.sendRate),
    }
  }

  private async setLists(db: AppDatabase, campaignId: string, listIds: string[]): Promise<void> {
    await db.delete(mailCampaignLists).where(eq(mailCampaignLists.campaignId, campaignId))
    if (listIds.length > 0) {
      await db.insert(mailCampaignLists).values(listIds.map((listId, position) => ({ campaignId, listId, position })))
    }
  }

  /** A new draft. Everything but the name may still be missing; scheduling checks it is complete. */
  async create(
    input: Partial<CampaignDraft> & { name: string },
    by: { principalId: string; via: CampaignOrigin; apiKeyId?: string | null },
  ): Promise<CampaignView> {
    const d = await this.checkDraft({
      templateId: null,
      listIds: [],
      fromAddress: null,
      replyTo: null,
      subject: null,
      preheader: null,
      batchSize: CAMPAIGN_LIMITS.batchSize.default,
      batchWindowMinutes: CAMPAIGN_LIMITS.batchWindowMinutes.default,
      sendRate: CAMPAIGN_LIMITS.sendRate.default,
      ...input,
    })
    const db = await this.db()
    const row = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(mailCampaigns)
        .values({
          name: d.name,
          templateId: d.templateId,
          fromAddress: d.fromAddress,
          replyTo: d.replyTo,
          subject: d.subject,
          preheader: d.preheader,
          batchSize: d.batchSize,
          batchWindowMinutes: d.batchWindowMinutes,
          sendRate: d.sendRate,
          createdVia: by.via,
          apiKeyId: by.apiKeyId ?? null,
          createdBy: by.principalId,
        })
        .returning()
      if (!created) throw new Error('mail_campaigns insert returned no row')
      await this.setLists(tx as unknown as AppDatabase, created.id, d.listIds)
      return created
    })
    await this.deps.emit('email.campaign_created', { campaignId: row.id, name: row.name, via: by.via }, by.principalId)
    return this.get(row.id)
  }

  /** Changes a draft, a scheduled or a paused campaign (a paused one sends the rest as changed). */
  async update(id: string, patch: Partial<CampaignDraft>, by: { principalId: string }): Promise<CampaignView> {
    const row = await this.getRow(id)
    if (!EDITABLE.includes(row.status)) {
      throw new CampaignError(
        row.status === 'running' ? m.email_campaign_err_running_change() : m.email_campaign_err_sent_no_change(),
      )
    }
    const current = await this.listsOf(id)
    const d = await this.checkDraft({
      name: patch.name ?? row.name,
      templateId: patch.templateId !== undefined ? patch.templateId : row.templateId,
      listIds: patch.listIds ?? current.map((l) => l.id),
      fromAddress: patch.fromAddress !== undefined ? patch.fromAddress : row.fromAddress,
      replyTo: patch.replyTo !== undefined ? patch.replyTo : row.replyTo,
      subject: patch.subject !== undefined ? patch.subject : row.subject,
      preheader: patch.preheader !== undefined ? patch.preheader : row.preheader,
      batchSize: patch.batchSize ?? row.batchSize,
      batchWindowMinutes: patch.batchWindowMinutes ?? row.batchWindowMinutes,
      sendRate: patch.sendRate ?? row.sendRate,
    })
    if (row.startedAt && patch.listIds && d.listIds.join() !== current.map((l) => l.id).join()) {
      throw new CampaignError(m.email_campaign_err_lists_fixed())
    }
    const db = await this.db()
    await db.transaction(async (tx) => {
      await tx
        .update(mailCampaigns)
        .set({
          name: d.name,
          templateId: d.templateId,
          fromAddress: d.fromAddress,
          replyTo: d.replyTo,
          subject: d.subject,
          preheader: d.preheader,
          batchSize: d.batchSize,
          batchWindowMinutes: d.batchWindowMinutes,
          sendRate: d.sendRate,
          updatedAt: this.now(),
        })
        .where(eq(mailCampaigns.id, id))
      if (patch.listIds) await this.setLists(tx as unknown as AppDatabase, id, d.listIds)
    })
    await this.deps.emit('email.campaign_updated', { campaignId: id, name: d.name }, by.principalId)
    return this.get(id)
  }

  /** Deletes a campaign and its delivery records; the mails it sent stay in the sent-mail log. */
  async delete(id: string, by: { principalId: string }): Promise<void> {
    const row = await this.getRow(id)
    if (row.status === 'running') throw new CampaignError(m.email_campaign_err_running_delete())
    await (await this.db()).delete(mailCampaigns).where(eq(mailCampaigns.id, id))
    await this.deps.emit('email.campaign_deleted', { campaignId: id, name: row.name }, by.principalId)
  }

  /** What the campaign needs before it may go out: an email with an unsubscribe link that compiles, lists, people. */
  private async checkReady(row: CampaignRow): Promise<{ audience: number }> {
    if (!row.templateId) throw new CampaignError(m.email_campaign_err_choose_email())
    let template: TemplateRow
    try {
      template = await this.deps.templates.getTemplate(row.templateId)
    } catch (err) {
      if (err instanceof TemplateError) throw new CampaignError(m.email_campaign_err_email_deleted())
      throw err
    }
    const lists = await this.listsOf(row.id)
    if (lists.length === 0) throw new CampaignError(m.email_campaign_err_choose_list())
    const variables = [...(await this.deps.templates.variablesOf(template)), ...subjectVariables(row.subject)]
    if (!hasUnsubscribeLink(variables)) {
      throw new CampaignError(
        m.email_campaign_err_no_unsubscribe({ variable: '{{ unsubscribe_url }}' }),
      )
    }
    const content = await this.content(row, template)
    const preview = await previewCampaignMail(content, { email: 'preview@example.com', unsubscribe_url: 'https://example.com/unsubscribe' })
    if (preview.problems.length > 0) throw new CampaignError(m.email_campaign_err_cannot_build({ problems: preview.problems.join(' ') }))
    const audience = await this.audienceSize(row.id)
    if (audience === 0) throw new CampaignError(m.email_campaign_err_no_audience())
    return { audience }
  }

  private async content(row: CampaignRow, template: TemplateRow): Promise<CampaignContent> {
    const layout = template.layoutId ? await this.deps.templates.getLayout(template.layoutId) : null
    return { template, layout, subject: row.subject, preheader: row.preheader, brand: await this.deps.templates.brand() }
  }

  /**
   * Sends now (`at` omitted or past) or at `at` (Owlery's scheduleCampaign / sendCampaign). The send
   * starts on the next background pass after that time. A sent campaign may be scheduled again: it
   * then reaches only the addresses that joined its lists since — nobody gets it twice.
   */
  async schedule(id: string, at: Date | null, by: { principalId: string }): Promise<CampaignView> {
    const row = await this.getRow(id)
    if (row.status === 'running') throw new CampaignError(m.email_campaign_err_running())
    const { audience } = await this.checkReady(row)
    const now = this.now()
    const when = at && at.getTime() > now.getTime() ? at : now
    const [updated] = await (await this.db())
      .update(mailCampaigns)
      .set({ status: 'scheduled', scheduledAt: when, pausedReason: null, pausedReasonFact: null, nextBatchAt: null, finishedAt: null, updatedAt: now })
      .where(and(eq(mailCampaigns.id, id), inArray(mailCampaigns.status, ['draft', 'scheduled', 'paused', 'sent'])))
      .returning()
    if (!updated) throw new CampaignError(m.email_campaign_err_started_meanwhile())
    await this.deps.emit('email.campaign_scheduled', { campaignId: id, name: row.name, scheduledAt: when.toISOString(), audience }, by.principalId)
    return this.get(id)
  }

  /** Stops sending after the mail being sent now; resume carries on with the rest. */
  async pause(id: string, by: { principalId: string }): Promise<CampaignView> {
    const row = await this.getRow(id)
    if (row.status !== 'scheduled' && row.status !== 'running') throw new CampaignError(m.email_campaign_err_pause_state())
    const [updated] = await (await this.db())
      .update(mailCampaigns)
      .set({ status: 'paused', pausedReason: null, pausedReasonFact: null, updatedAt: this.now() })
      .where(and(eq(mailCampaigns.id, id), inArray(mailCampaigns.status, ['scheduled', 'running'])))
      .returning()
    if (!updated) throw new CampaignError(m.email_campaign_err_finished_meanwhile())
    await this.deps.emit('email.campaign_paused', { campaignId: id, name: row.name, reason: null }, by.principalId)
    return this.get(id)
  }

  /** Carries on: before its time it waits again, a started send continues with whoever is left. */
  async resume(id: string, by: { principalId: string }): Promise<CampaignView> {
    const row = await this.getRow(id)
    if (row.status !== 'paused') throw new CampaignError(m.email_campaign_err_resume_state())
    // Paused before its (latest) schedule began: it waits for its time again; else the send goes on.
    const started = row.startedAt !== null && row.scheduledAt !== null && row.startedAt.getTime() >= row.scheduledAt.getTime()
    if (!started) await this.checkReady(row)
    const status: CampaignStatus = started ? 'running' : 'scheduled'
    const [updated] = await (await this.db())
      .update(mailCampaigns)
      .set({ status, pausedReason: null, pausedReasonFact: null, nextBatchAt: null, updatedAt: this.now() })
      .where(and(eq(mailCampaigns.id, id), eq(mailCampaigns.status, 'paused')))
      .returning()
    if (!updated) throw new CampaignError(m.email_campaign_err_changed_meanwhile())
    await this.deps.emit('email.campaign_resumed', { campaignId: id, name: row.name, status }, by.principalId)
    return this.get(id)
  }

  /** The background send paused itself; the reason is shown on the campaign and in the event. */
  private async pauseForReason(row: CampaignRow, reason: string | StoredFact): Promise<void> {
    // A fact is stored too and worded in the reader's language; the text column keeps the English.
    const pausedReasonFact = typeof reason === 'string' ? null : reason
    if (typeof reason !== 'string') reason = wordFact(reason, 'en')
    await (await this.db())
      .update(mailCampaigns)
      .set({ status: 'paused', pausedReason: reason, pausedReasonFact, leaseUntil: null, updatedAt: this.now() })
      .where(and(eq(mailCampaigns.id, row.id), eq(mailCampaigns.status, 'running')))
    await this.deps.emit('email.campaign_paused', { campaignId: row.id, name: row.name, reason })
  }

  // ─── the background send ───────────────────────────────────────────────────

  /**
   * One pass (the email module's tick): starts the campaigns whose time has come, then sends batches
   * of the running ones until the budget is spent. Safe on two servers at once (atomic claims).
   */
  async tick(budgetMs = CAMPAIGN_TICK_BUDGET_MS): Promise<{ started: number; sent: number; finished: number }> {
    const deadline = this.now().getTime() + budgetMs
    let started = 0
    let sent = 0
    let finished = 0
    const db = await this.db()
    const due = await db
      .select({ id: mailCampaigns.id })
      .from(mailCampaigns)
      .where(and(eq(mailCampaigns.status, 'scheduled'), lte(mailCampaigns.scheduledAt, this.now())))
      .orderBy(asc(mailCampaigns.scheduledAt))
    for (const c of due) if (await this.start(c.id)) started += 1
    const running = await db
      .select({ id: mailCampaigns.id })
      .from(mailCampaigns)
      .where(eq(mailCampaigns.status, 'running'))
      .orderBy(asc(mailCampaigns.startedAt))
    for (const c of running) {
      if (this.now().getTime() >= deadline) break
      const out = await this.runBatch(c.id, deadline)
      sent += out.sent
      if (out.finished) finished += 1
    }
    return { started, sent, finished }
  }

  /** scheduled → running, and the audience fixed, in one transaction. False when another server won. */
  async start(id: string): Promise<boolean> {
    const now = this.now()
    const db = await this.db()
    const row = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(mailCampaigns)
        .set({ status: 'running', startedAt: now, nextBatchAt: null, leaseUntil: null, updatedAt: now })
        .where(and(eq(mailCampaigns.id, id), eq(mailCampaigns.status, 'scheduled'), lte(mailCampaigns.scheduledAt, now)))
        .returning()
      if (!claimed) return null
      // One row per address: the first list (in the campaign's order) that has it subscribed. Already
      // reached addresses (a sent campaign scheduled again) keep their row: ON CONFLICT DO NOTHING.
      await tx.execute(sql`
        INSERT INTO mail_campaign_recipients (campaign_id, email, contact_id, list_id)
        SELECT DISTINCT ON (c.email) ${id}::uuid, c.email, c.id, c.list_id
        FROM mail_contacts c
        JOIN mail_campaign_lists cl ON cl.list_id = c.list_id AND cl.campaign_id = ${id}::uuid
        WHERE c.status = 'subscribed'
        ORDER BY c.email, cl.position, c.created_at
        ON CONFLICT (campaign_id, email) DO NOTHING`)
      return claimed
    })
    if (!row) return false
    const [n] = await db
      .select({ n: count() })
      .from(mailCampaignRecipients)
      .where(and(eq(mailCampaignRecipients.campaignId, id), eq(mailCampaignRecipients.status, 'pending')))
    await this.deps.emit('email.campaign_started', { campaignId: id, name: row.name, recipients: n?.n ?? 0 })
    return true
  }

  private async claimLease(id: string): Promise<CampaignRow | null> {
    const now = this.now()
    const [row] = await (await this.db())
      .update(mailCampaigns)
      .set({ leaseUntil: new Date(now.getTime() + CAMPAIGN_LEASE_MS), updatedAt: now })
      .where(
        and(
          eq(mailCampaigns.id, id),
          eq(mailCampaigns.status, 'running'),
          or(isNull(mailCampaigns.leaseUntil), lt(mailCampaigns.leaseUntil, now)),
          or(isNull(mailCampaigns.nextBatchAt), lte(mailCampaigns.nextBatchAt, now)),
        ),
      )
      .returning()
    return row ?? null
  }

  private async releaseLease(id: string, nextBatchAt: Date | null): Promise<void> {
    await (await this.db()).update(mailCampaigns).set({ leaseUntil: null, nextBatchAt, updatedAt: this.now() }).where(eq(mailCampaigns.id, id))
  }

  private async setRecipient(id: string, patch: Partial<typeof mailCampaignRecipients.$inferInsert>): Promise<void> {
    await (await this.db())
      .update(mailCampaignRecipients)
      .set({ ...patch, updatedAt: this.now() })
      .where(eq(mailCampaignRecipients.id, id))
  }

  /** The latest log row this campaign wrote for an address (the one send path logs before it hands over). */
  private async latestMessage(campaignId: string, email: string): Promise<MessageRow | null> {
    const [m] = await (await this.db())
      .select()
      .from(mailMessages)
      .where(and(eq(mailMessages.campaignId, campaignId), eq(mailMessages.toAddress, normalizeEmail(email))))
      .orderBy(desc(mailMessages.createdAt))
      .limit(1)
    return m ?? null
  }

  /** Recipients left "sending" by a server that stopped mid-batch, settled from the sent-mail log. */
  async settleInterrupted(campaignId: string): Promise<number> {
    const stuck = await (await this.db())
      .select()
      .from(mailCampaignRecipients)
      .where(and(eq(mailCampaignRecipients.campaignId, campaignId), eq(mailCampaignRecipients.status, 'sending')))
    for (const r of stuck) {
      const m = await this.latestMessage(campaignId, r.email)
      if (!m || m.createdAt.getTime() < r.updatedAt.getTime()) {
        // Never reached the log in this attempt: nothing went to Amazon, so it is sent now.
        await this.setRecipient(r.id, { status: 'pending' })
      } else if (m.status === 'queued') {
        await this.setRecipient(r.id, { status: 'failed', messageId: m.id, error: INTERRUPTED })
      } else if (m.status === 'suppressed') {
        await this.setRecipient(r.id, { status: 'suppressed', messageId: m.id })
      } else if (m.status === 'failed') {
        await this.setRecipient(r.id, { status: 'failed', messageId: m.id, error: m.error })
      } else {
        await this.setRecipient(r.id, { status: 'sent', messageId: m.id, sentAt: r.sentAt ?? m.updatedAt })
      }
    }
    return stuck.length
  }

  /** One pending recipient, marked "sending" (SKIP LOCKED: two servers never take the same one). */
  private async claimRecipient(campaignId: string): Promise<RecipientRow | null> {
    const db = await this.db()
    // updated_at on the database clock, like mail_messages.created_at: settleInterrupted compares the two.
    const claimed = await db.execute<{ id: string }>(sql`
      UPDATE mail_campaign_recipients SET status = 'sending', attempts = attempts + 1, updated_at = now()
      WHERE id = (
        SELECT id FROM mail_campaign_recipients
        WHERE campaign_id = ${campaignId}::uuid AND status = 'pending'
        ORDER BY email LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING id`)
    const id = [...claimed][0]?.id
    if (!id) return null
    const [row] = await db.select().from(mailCampaignRecipients).where(eq(mailCampaignRecipients.id, id)).limit(1)
    return row ?? null
  }

  /** The address's subscribed contact on the campaign's lists right now (the recorded one first), or null. */
  private async subscribedContact(r: RecipientRow, listIds: string[]): Promise<ContactRow | null> {
    if (listIds.length === 0) return null
    const rows = await (await this.db())
      .select()
      .from(mailContacts)
      .where(and(eq(mailContacts.email, r.email), inArray(mailContacts.listId, listIds), eq(mailContacts.status, 'subscribed')))
    if (rows.length === 0) return null
    return rows.find((c) => c.id === r.contactId) ?? rows.sort((a, b) => listIds.indexOf(a.listId) - listIds.indexOf(b.listId))[0]!
  }

  private async currentStatus(id: string): Promise<CampaignStatus | null> {
    const [row] = await (await this.db()).select({ status: mailCampaigns.status }).from(mailCampaigns).where(eq(mailCampaigns.id, id)).limit(1)
    return row?.status ?? null
  }

  private unsubscribeLinks(contact: ContactRow, campaignId: string) {
    const q = `?campaign=${campaignId}`
    return {
      page: `${this.deps.audience.unsubscribeUrl(contact.token)}${q}`,
      oneClick: `${this.deps.audience.oneClickUrl(contact.token)}${q}`,
    }
  }

  /**
   * Sends one batch of a running campaign (Owlery's processCampaignBatch + executeEmail): up to its
   * batch size, at its rate, until the deadline. Finishes the campaign when nobody is left.
   */
  async runBatch(id: string, deadline: number): Promise<{ sent: number; finished: boolean }> {
    const c = await this.claimLease(id)
    if (!c) return { sent: 0, finished: false }
    let next: Date | null = null
    let processed = 0
    try {
      await this.settleInterrupted(c.id)
      const lists = (await this.listsOf(c.id)).map((l) => l.id)
      let template: TemplateRow | null
      try {
        template = c.templateId ? await this.deps.templates.getTemplate(c.templateId) : null
      } catch (err) {
        if (!(err instanceof TemplateError)) throw err
        template = null
      }
      if (!template) {
        await this.pauseForReason(c, fact('email_campaign_paused_email_deleted'))
        return { sent: 0, finished: false }
      }
      const content = await this.content(c, template)
      const gap = 1000 / c.sendRate
      let lastSendAt = 0
      let consecutiveFailures = 0
      let lastError: string | StoredFact = ''

      while (processed < c.batchSize && this.now().getTime() < deadline) {
        if ((await this.currentStatus(c.id)) !== 'running') return { sent: processed, finished: false }
        const r = await this.claimRecipient(c.id)
        if (!r) break
        const contact = await this.subscribedContact(r, lists)
        if (!contact) {
          await this.setRecipient(r.id, { status: 'skipped', error: 'No longer subscribed on the campaign’s lists when its turn came.' })
          continue
        }
        const links = this.unsubscribeLinks(contact, c.id)
        const variables: Record<string, string> = {
          ...contact.properties,
          email: contact.email,
          ...(contact.firstName ? { firstName: contact.firstName } : {}),
          ...(contact.lastName ? { lastName: contact.lastName } : {}),
          unsubscribe_url: links.page,
          owlery_unsubscribe_url: links.page,
        }
        let mail: Awaited<ReturnType<typeof renderCampaignMail>>
        try {
          mail = await renderCampaignMail(content, variables, this.deps.origin)
        } catch (err) {
          if (!(err instanceof TemplateRenderError)) throw err
          await this.setRecipient(r.id, { status: 'failed', contactId: contact.id, error: err.message })
          lastError = err.message
          consecutiveFailures += 1
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            await this.pauseForReason(c, fact('email_campaign_paused_build_failures', { count: consecutiveFailures, reason: lastError }))
            return { sent: processed, finished: false }
          }
          continue
        }

        await this.sleep(lastSendAt + gap - this.now().getTime())
        lastSendAt = this.now().getTime()
        try {
          const out = await this.deps.owlery.send({
            to: contact.email,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            ...(c.fromAddress ? { from: c.fromAddress } : {}),
            ...(c.replyTo ? { replyTo: c.replyTo } : {}),
            source: 'campaign',
            campaignId: c.id,
            contactId: contact.id,
            templateId: template.id,
            headers: [
              { name: 'List-Unsubscribe', value: `<${links.oneClick}>` },
              { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
            ],
          })
          const at = this.now()
          if (out.status === 'suppressed') {
            await this.setRecipient(r.id, { status: 'suppressed', contactId: contact.id, listId: contact.listId, messageId: out.id, error: null })
            await this.deps.emit('email.campaign_mail_suppressed', { campaignId: c.id, recipientId: r.id, messageId: out.id, to: contact.email, occurredAt: at.toISOString() })
          } else {
            await this.setRecipient(r.id, { status: 'sent', contactId: contact.id, listId: contact.listId, messageId: out.id, sentAt: at, error: null })
            await this.deps.emit('email.campaign_mail_sent', { campaignId: c.id, recipientId: r.id, messageId: out.id, to: contact.email, occurredAt: at.toISOString() })
          }
          consecutiveFailures = 0
          processed += 1
        } catch (err) {
          const amazon = err instanceof MailSetupError && err.cause !== undefined ? awsErrorCode(err.cause) : null
          if (err instanceof ReputationHoldError || err instanceof MailNotConfiguredError || (err instanceof MailSetupError && amazon === null && err.cause === undefined)) {
            // Nothing was logged or handed over: the recipient waits for the resume.
            await this.setRecipient(r.id, { status: 'pending' })
            await this.pauseForReason(c, err.fact ?? err.message)
            return { sent: processed, finished: false }
          }
          if (err instanceof MailSetupError) {
            const m = await this.latestMessage(c.id, contact.email)
            if (amazon !== null && THROTTLING_CODES.has(amazon)) {
              await this.setRecipient(r.id, { status: 'pending', error: err.message })
              next = new Date(this.now().getTime() + THROTTLE_BACKOFF_MS)
              return { sent: processed, finished: false }
            }
            await this.setRecipient(r.id, { status: 'failed', contactId: contact.id, messageId: m?.id ?? null, error: err.message })
            await this.deps.emit('email.campaign_mail_failed', {
              campaignId: c.id,
              recipientId: r.id,
              messageId: m?.id ?? null,
              to: contact.email,
              error: err.message,
              occurredAt: this.now().toISOString(),
            })
            lastError = err.fact ?? err.message
            consecutiveFailures += 1
            processed += 1
            if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
              await this.pauseForReason(c, fact('email_campaign_paused_send_failures', { count: consecutiveFailures, reason: lastError }))
              return { sent: processed, finished: false }
            }
            continue
          }
          // Anything else is a bug or the database: put the recipient back unless its mail reached the log.
          const m = await this.latestMessage(c.id, contact.email)
          if (!m || m.createdAt.getTime() < r.updatedAt.getTime()) await this.setRecipient(r.id, { status: 'pending' })
          throw err
        }
      }

      const db = await this.db()
      const [left] = await db
        .select({ n: count() })
        .from(mailCampaignRecipients)
        .where(and(eq(mailCampaignRecipients.campaignId, c.id), inArray(mailCampaignRecipients.status, ['pending', 'sending'])))
      if ((left?.n ?? 0) === 0) {
        const now = this.now()
        const [done] = await db
          .update(mailCampaigns)
          .set({ status: 'sent', finishedAt: now, leaseUntil: null, nextBatchAt: null, updatedAt: now })
          .where(and(eq(mailCampaigns.id, c.id), eq(mailCampaigns.status, 'running')))
          .returning()
        if (done) {
          const stats = (await this.statsOf([c.id])).get(c.id) ?? emptyStats()
          await this.deps.emit('email.campaign_sent', { campaignId: c.id, name: c.name, ...stats })
          return { sent: processed, finished: true }
        }
        return { sent: processed, finished: false }
      }
      // A full batch waits for the batch window; a batch cut short by the deadline goes on next pass.
      if (processed >= c.batchSize && c.batchWindowMinutes > 0) next = new Date(this.now().getTime() + c.batchWindowMinutes * 60_000)
      return { sent: processed, finished: false }
    } finally {
      const status = await this.currentStatus(c.id)
      if (status === 'running') await this.releaseLease(c.id, next)
      else if (status !== null) await (await this.db()).update(mailCampaigns).set({ leaseUntil: null }).where(eq(mailCampaigns.id, c.id))
    }
  }

  // ─── what happened to the mails ────────────────────────────────────────────

  private async recipientOf(message: MessageRow): Promise<RecipientRow | null> {
    const db = await this.db()
    const [byMessage] = await db.select().from(mailCampaignRecipients).where(eq(mailCampaignRecipients.messageId, message.id)).limit(1)
    if (byMessage) return byMessage
    if (!message.campaignId) return null
    const [byAddress] = await db
      .select()
      .from(mailCampaignRecipients)
      .where(and(eq(mailCampaignRecipients.campaignId, message.campaignId), eq(mailCampaignRecipients.email, normalizeEmail(message.toAddress))))
      .limit(1)
    return byAddress ?? null
  }

  /** Marks the first time a campaign mail was delivered, opened, clicked, bounced or complained about (SES events). */
  async applyEvent(e: ParsedSesEvent, message: MessageRow): Promise<void> {
    if (!message.campaignId) return
    const r = await this.recipientOf(message)
    if (!r) return
    const at = e.occurredAt
    const col = {
      sent: mailCampaignRecipients.sentAt,
      delivered: mailCampaignRecipients.deliveredAt,
      opened: mailCampaignRecipients.openedAt,
      clicked: mailCampaignRecipients.clickedAt,
      bounced: mailCampaignRecipients.bouncedAt,
      complained: mailCampaignRecipients.complainedAt,
    } as const
    const key = e.status as keyof typeof col
    if (!(key in col)) return
    // The unsubscribe link is the campaign's own; following it is not engagement (Owlery: isUnsubClick).
    const link = typeof e.detail.link === 'string' ? e.detail.link : null
    if (key === 'clicked' && link && (link.startsWith(`${this.deps.origin()}/mail/unsubscribe/`) || link.startsWith(`${this.deps.origin()}/api/mail/unsubscribe/`))) return
    const field = {
      sent: 'sentAt',
      delivered: 'deliveredAt',
      opened: 'openedAt',
      clicked: 'clickedAt',
      bounced: 'bouncedAt',
      complained: 'complainedAt',
    } as const
    const patch: Partial<typeof mailCampaignRecipients.$inferInsert> = { updatedAt: this.now() }
    patch[field[key]] = at
    if (r.messageId === null) patch.messageId = message.id
    // Amazon confirms a mail the send could not confirm (interrupted, see settleInterrupted).
    if (r.status === 'sending' || r.status === 'failed') {
      patch.status = 'sent'
      patch.error = null
      if (key !== 'sent') patch.sentAt = r.sentAt ?? at
    }
    if (key === 'bounced') patch.hardBounced = e.detail.bounceType === 'Permanent'
    const changed = await (await this.db())
      .update(mailCampaignRecipients)
      .set(patch)
      .where(and(eq(mailCampaignRecipients.id, r.id), isNull(col[key])))
      .returning({ id: mailCampaignRecipients.id })
    if (changed.length === 0) return
    // A Send event only matters when it confirms a mail the send itself could not (interrupted).
    if (key === 'sent' && patch.status !== 'sent') return
    const type = `email.campaign_mail_${key}` as const
    await this.deps.emit(type, {
      campaignId: message.campaignId,
      recipientId: r.id,
      messageId: message.id,
      to: r.email,
      occurredAt: at.toISOString(),
      ...(key === 'clicked' ? { link } : {}),
      ...(key === 'bounced' ? { bounceType: e.detail.bounceType ?? null, hard: patch.hardBounced === true } : {}),
    })
  }

  /** Someone unsubscribed through this campaign's link (the unsubscribe page or the one-click POST). */
  async recordUnsubscribe(campaignId: string, token: string): Promise<void> {
    if (!UUID.test(campaignId)) return
    const contact = await this.deps.audience.contactByToken(token)
    if (!contact) return
    const now = this.now()
    const changed = await (await this.db())
      .update(mailCampaignRecipients)
      .set({ unsubscribedAt: now, updatedAt: now })
      .where(
        and(
          eq(mailCampaignRecipients.campaignId, campaignId),
          eq(mailCampaignRecipients.email, contact.email),
          isNull(mailCampaignRecipients.unsubscribedAt),
        ),
      )
      .returning({ id: mailCampaignRecipients.id, messageId: mailCampaignRecipients.messageId })
    const r = changed[0]
    if (!r) return
    await this.deps.emit('email.campaign_mail_unsubscribed', {
      campaignId,
      recipientId: r.id,
      messageId: r.messageId,
      to: contact.email,
      list: contact.listName,
      occurredAt: now.toISOString(),
    })
  }

  /** Every campaign table (e2e harness reset); recipients and list links cascade. */
  async clearAll(): Promise<void> {
    await (await this.db()).delete(mailCampaigns)
  }
}
