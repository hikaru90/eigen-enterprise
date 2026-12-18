import type { EmailPlatform } from '../service'
import { fact } from '$lib/i18n/stored-fact'
import type { CampaignView, RecipientRow } from './service'
import { z } from 'zod'
import { wordStoredFor } from '$lib/server/i18n/stored-for-reader'
import type { ToolDescriptor } from '$lib/kernel/types'
import { RECIPIENT_STATUSES } from '$lib/server/db/email-campaigns.schema'
import { EMAIL_MODULE_ID } from '../../manifest'
import { CAMPAIGN_LIMITS } from './service'

/**
 * The campaign tools (Owlery's campaign API as registry actions, so the CLI, MCP and the assistant
 * can do everything Email › Marketing mail › Campaigns does). Reads are free; changes wait on the
 * approval gate (EMAIL_PLATFORM_WRITE_TOOLS). Scheduling and resuming mail everyone on the lists:
 * external, like starting a flow. No tool returns or records a mail's body.
 */

const ROLES = { roles: ['admin', 'agent'] }

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** A campaign as the tools and the public API show it. */
export function campaignOut(c: CampaignView) {
  return {
    id: c.id,
    name: c.name,
    status: c.status,
    templateId: c.templateId,
    templateName: c.templateName,
    lists: c.lists,
    from: c.fromAddress,
    replyTo: c.replyTo,
    subject: c.subject,
    preheader: c.preheader,
    scheduledAt: iso(c.scheduledAt),
    batchSize: c.batchSize,
    batchWindowMinutes: c.batchWindowMinutes,
    sendRate: c.sendRate,
    startedAt: iso(c.startedAt),
    finishedAt: iso(c.finishedAt),
    pausedReason: c.pausedReason,
    createdVia: c.createdVia,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    stats: c.stats,
  }
}

/** A campaign as a tool caller reads it: why it paused itself worded in the caller's language. */
export async function campaignOutFor(principalId: string, c: CampaignView) {
  return { ...campaignOut(c), pausedReason: await wordStoredFor(principalId, c.pausedReasonFact, c.pausedReason) }
}

/** One recipient's delivery record. */
export function recipientOut(r: RecipientRow) {
  return {
    id: r.id,
    email: r.email,
    status: r.status,
    messageId: r.messageId,
    error: r.error,
    attempts: r.attempts,
    sentAt: iso(r.sentAt),
    deliveredAt: iso(r.deliveredAt),
    openedAt: iso(r.openedAt),
    clickedAt: iso(r.clickedAt),
    bouncedAt: iso(r.bouncedAt),
    hardBounced: r.hardBounced,
    complainedAt: iso(r.complainedAt),
    unsubscribedAt: iso(r.unsubscribedAt),
    updatedAt: r.updatedAt.toISOString(),
  }
}

const settings = {
  templateId: z.uuid().nullable().optional(),
  listIds: z.array(z.uuid()).max(50).optional(),
  from: z.email().nullable().optional(),
  replyTo: z.email().nullable().optional(),
  subject: z.string().max(998).nullable().optional(),
  preheader: z.string().max(500).nullable().optional(),
  batchSize: z.number().int().min(CAMPAIGN_LIMITS.batchSize.min).max(CAMPAIGN_LIMITS.batchSize.max).optional(),
  batchWindowMinutes: z
    .number()
    .int()
    .min(CAMPAIGN_LIMITS.batchWindowMinutes.min)
    .max(CAMPAIGN_LIMITS.batchWindowMinutes.max)
    .optional(),
  sendRate: z.number().int().min(CAMPAIGN_LIMITS.sendRate.min).max(CAMPAIGN_LIMITS.sendRate.max).optional(),
}

export const campaignCreateInput = z.object({ name: z.string().trim().min(1).max(200), ...settings }).strict()
export const campaignUpdateInput = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(200).optional(), ...settings }).strict()
export const campaignScheduleInput = z
  .object({
    id: z.uuid(),
    /** ISO 8601 time to start sending; omitted = now. */
    at: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
const byId = z.object({ id: z.uuid() }).strict()
const listInput = z
  .object({ limit: z.number().int().min(1).max(100).default(50), before: z.iso.datetime({ offset: true }).optional() })
  .strict()
const recipientsInput = z
  .object({
    id: z.uuid(),
    status: z.enum(RECIPIENT_STATUSES).optional(),
    limit: z.number().int().min(1).max(500).default(100),
    before: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()

/** The settings part of a create/update input, in the service's names (undefined = unchanged). */
export function draftPatch(p: Omit<z.infer<typeof campaignUpdateInput>, 'id'> | z.infer<typeof campaignCreateInput>) {
  return {
    ...('name' in p && p.name !== undefined ? { name: p.name } : {}),
    ...(p.templateId !== undefined ? { templateId: p.templateId } : {}),
    ...(p.listIds !== undefined ? { listIds: p.listIds } : {}),
    ...(p.from !== undefined ? { fromAddress: p.from } : {}),
    ...(p.replyTo !== undefined ? { replyTo: p.replyTo } : {}),
    ...(p.subject !== undefined ? { subject: p.subject } : {}),
    ...(p.preheader !== undefined ? { preheader: p.preheader } : {}),
    ...(p.batchSize !== undefined ? { batchSize: p.batchSize } : {}),
    ...(p.batchWindowMinutes !== undefined ? { batchWindowMinutes: p.batchWindowMinutes } : {}),
    ...(p.sendRate !== undefined ? { sendRate: p.sendRate } : {}),
  }
}

export function createEmailCampaignTools(platform: () => Promise<EmailPlatform>): ToolDescriptor[] {
  const campaigns = async () => (await platform()).campaigns
  return [
    {
      name: 'email.campaign_list',
      module: EMAIL_MODULE_ID,
      summary:
        'The campaigns, newest first: status (draft | scheduled | running | paused | sent), email, lists, sender, schedule, and the stats (total, sent, delivered, opened, clicked, bounced, complained, unsubscribed, suppressed, skipped, failed). Page with "before" (the last createdAt).',
      auditClass: 'read',
      inputSchema: listInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = listInput.parse(input)
        const rows = await (await campaigns()).list({ limit: p.limit, ...(p.before ? { before: new Date(p.before) } : {}) })
        return Promise.all(rows.map((c) => campaignOutFor(ctx.principal.id, c)))
      },
    },
    {
      name: 'email.campaign_get',
      module: EMAIL_MODULE_ID,
      summary:
        'One campaign: its settings (email, lists, sender, reply-to, subject and preview-text overrides, schedule, batch size, pause between batches, mails per second), status, why it paused itself (pausedReason), and its stats from Amazon SES events.',
      auditClass: 'read',
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => await campaignOutFor(ctx.principal.id, await (await campaigns()).get(byId.parse(input).id)),
    },
    {
      name: 'email.campaign_recipients',
      module: EMAIL_MODULE_ID,
      summary:
        'A campaign\'s per-recipient delivery records: address, status (pending | sending | sent | suppressed | skipped | failed), the sent-mail log id, the error, and when it was sent, delivered, opened, clicked, bounced (hard or not), complained, unsubscribed. Filter by status; page with "before" (the last updatedAt). Never the body.',
      auditClass: 'read',
      inputSchema: recipientsInput,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = recipientsInput.parse(input)
        const rows = await (await campaigns()).recipients(p.id, {
          limit: p.limit,
          ...(p.status ? { status: p.status } : {}),
          ...(p.before ? { before: new Date(p.before) } : {}),
        })
        return rows.map(recipientOut)
      },
    },
    {
      name: 'email.campaign_create',
      module: EMAIL_MODULE_ID,
      summary:
        'Create a campaign draft: a name, the email it sends (templateId, any saved template — builder emails included; email.template_list), the lists (listIds; email.contact_lists), optionally a sender (from; email.sender_list, default sender otherwise), reply-to, subject and preview-text overrides, batch size, pause between batches (minutes) and mails per second. Nothing is sent until email.campaign_schedule.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof campaignCreateInput>) => fact('activity_email_campaign_create', { name: input.name }),
      inputSchema: campaignCreateInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = campaignCreateInput.parse(input)
        const c = await (await campaigns()).create({ name: p.name, ...draftPatch(p) }, { principalId: ctx.principal.id, via: 'agent' })
        return await campaignOutFor(ctx.principal.id, c)
      },
    },
    {
      name: 'email.campaign_update',
      module: EMAIL_MODULE_ID,
      summary:
        'Change a draft, scheduled or paused campaign (only the fields given; null clears an override). A paused campaign sends the rest as changed; once its send started, its lists are fixed.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_campaign_update'),
      inputSchema: campaignUpdateInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = campaignUpdateInput.parse(input)
        return await campaignOutFor(ctx.principal.id, await (await campaigns()).update(p.id, draftPatch(p), { principalId: ctx.principal.id }))
      },
    },
    {
      name: 'email.campaign_schedule',
      module: EMAIL_MODULE_ID,
      summary:
        'Send a campaign to everyone subscribed on its lists: now (no "at") or at "at" (ISO 8601). Checks first that it has an email with an unsubscribe link, lists and subscribers. Goes out in batches through the one send path (suppression list, reputation gate); nobody gets it twice. A sent campaign scheduled again reaches only people who joined since.',
      auditClass: 'mutate',
      // It mails everyone on the lists: external, like starting a flow.
      approvalRisk: 'external',
      activity: (input: z.infer<typeof campaignScheduleInput>) => fact(input.at ? 'activity_email_campaign_schedule' : 'activity_email_campaign_schedule_now'),
      inputSchema: campaignScheduleInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = campaignScheduleInput.parse(input)
        return await campaignOutFor(ctx.principal.id, await (await campaigns()).schedule(p.id, p.at ? new Date(p.at) : null, { principalId: ctx.principal.id }))
      },
    },
    {
      name: 'email.campaign_pause',
      module: EMAIL_MODULE_ID,
      summary: 'Pause a scheduled or sending campaign; it stops after the mail being sent right now. email.campaign_resume carries on.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_campaign_pause'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => await campaignOutFor(ctx.principal.id, await (await campaigns()).pause(byId.parse(input).id, { principalId: ctx.principal.id })),
    },
    {
      name: 'email.campaign_resume',
      module: EMAIL_MODULE_ID,
      summary:
        'Resume a paused campaign: a started send carries on with whoever is left; one paused before its time waits for it again. If it paused itself (pausedReason), fix the reason first.',
      auditClass: 'mutate',
      // Resuming mails the rest of the lists: external.
      approvalRisk: 'external',
      activity: () => fact('activity_email_campaign_resume'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => await campaignOutFor(ctx.principal.id, await (await campaigns()).resume(byId.parse(input).id, { principalId: ctx.principal.id })),
    },
    {
      name: 'email.campaign_delete',
      module: EMAIL_MODULE_ID,
      summary: 'Delete a campaign and its delivery records (pause a sending one first). The mails it sent stay in the sent-mail log.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_email_campaign_delete'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => {
        const { id } = byId.parse(input)
        await (await campaigns()).delete(id, { principalId: ctx.principal.id })
        return { id, removed: true }
      },
    },
  ]
}
