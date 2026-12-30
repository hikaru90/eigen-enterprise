import type { EmailPlatform } from './service'
import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import { wordStoredFor } from '$lib/server/i18n/stored-for-reader'
import type { ToolDescriptor } from '$lib/kernel/types'
import { EMAIL_MODULE_ID } from '../manifest'
import type { MailAnalyticsService } from './analytics/service'
import { createEmailAnalyticsTools } from './analytics/tools'
import { createEmailCampaignTools } from './campaigns/tools'
import { createEmailAudienceTools } from './audience-tools'
import { createEmailManageTools } from './manage-tools'
import { createMailDesignTools } from './design/tools'
import { reputationOut } from './reputation-service'
import { SUPPRESSION_REASONS } from '$lib/server/db/email.schema'
import { MESSAGE_STATUSES } from './status'
import type { WebhookService } from './webhooks/service'
import { createEmailWebhookTools } from './webhooks/tools'

/**
 * The assistant's hands on the email platform (plan/phase-polish-1.md P-6).
 * Reads are free; every change waits on the approval gate (APPROVAL_REQUIRED_TOOLS).
 * No tool returns or records a message body: the log tools give metadata and
 * the status timeline only, activity sentences name addresses, never content.
 */

export type EmailPlatformToolDeps = {
  platform?: () => EmailPlatform
  webhooks?: () => WebhookService
  analytics?: () => MailAnalyticsService
}

const ROLES = { roles: ['admin', 'agent'] }

export function createEmailPlatformTools(deps: EmailPlatformToolDeps = {}): ToolDescriptor[] {
  const platform = async (): Promise<EmailPlatform> => {
    if (deps.platform) return deps.platform()
    const { emailPlatform } = await import('./service')
    return emailPlatform()
  }

  const domainAdd = z.object({ domain: z.string().min(1) }).strict()
  const byId = z.object({ id: z.uuid() }).strict()
  const senderAdd = z.object({ address: z.email(), displayName: z.string().max(120).optional() }).strict()
  const emailOnly = z.object({ email: z.email() }).strict()
  const templateSend = z
    .object({
      templateId: z.uuid(),
      to: z.email(),
      variables: z.record(z.string(), z.string()).default({}),
      from: z.email().optional(),
    })
    .strict()
  const templatePreview = z
    .object({ id: z.uuid(), variables: z.record(z.string(), z.string()).optional() })
    .strict()
  const contactAdd = z
    .object({
      listId: z.uuid(),
      email: z.email(),
      firstName: z.string().max(200).optional(),
      lastName: z.string().max(200).optional(),
      /** The list's custom fields (and any other property), usable as {{ name }} in mail. */
      properties: z.record(z.string().max(64), z.union([z.string().max(10_000), z.number(), z.boolean()])).optional(),
      /** false: store them unsubscribed (no mail). */
      subscribed: z.boolean().optional(),
      /** They already confirmed with you (your own double opt-in): no confirmation mail, subscribed at once. */
      emailConfirmed: z.boolean().optional(),
    })
    .strict()
  const suppressionList = z
    .object({
      search: z.string().max(200).optional(),
      reason: z.enum(SUPPRESSION_REASONS).optional(),
      limit: z.number().int().min(1).max(500).default(500),
      offset: z.number().int().min(0).default(0),
    })
    .strict()
  const emailsInput = z.object({ emails: z.array(z.string().max(320)).min(1).max(10_000) }).strict()
  const logList = z
    .object({
      status: z.enum(MESSAGE_STATUSES).optional(),
      search: z.string().max(200).optional(),
      limit: z.number().int().min(1).max(100).default(20),
    })
    .strict()

  return [
    {
      name: 'email.domain_list',
      module: EMAIL_MODULE_ID,
      summary: 'The sender domains with their verification status and the DNS records the owner must publish (type, host, value, status).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async (ctx) => {
        const domains = await (await platform()).listDomains()
        return Promise.all(domains.map(async (d) => ({
          id: d.id,
          name: d.name,
          status: d.status,
          sendable: d.sendable,
          tracking: d.tracking,
          error: await wordStoredFor(ctx.principal.id, d.errorFacts, d.errorMessage),
          records: d.records,
        })))
      },
    },
    {
      name: 'email.domain_add',
      module: EMAIL_MODULE_ID,
      summary: 'Add a sender domain at Amazon SES with its own DKIM key. Returns the DNS records the owner must add at their DNS provider.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof domainAdd>) => fact('activity_email_domain_add', { domain: input.domain }),
      inputSchema: domainAdd,
      permission: ROLES,
      handler: async (ctx, input) => {
        const d = await (await platform()).addDomain(domainAdd.parse(input).domain, ctx.principal.id)
        return { id: d.id, name: d.name, status: d.status, records: d.records }
      },
    },
    {
      name: 'email.domain_recheck',
      module: EMAIL_MODULE_ID,
      summary: "Ask Amazon again whether a domain's DNS records are in place; returns the new status per record.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_domain_recheck'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => {
        const d = await (await platform()).recheckDomain(byId.parse(input).id)
        const error = await wordStoredFor(ctx.principal.id, d.errorFacts, d.errorMessage)
        return { id: d.id, name: d.name, status: d.status, sendable: d.sendable, error, records: d.records }
      },
    },
    {
      name: 'email.sender_list',
      module: EMAIL_MODULE_ID,
      summary: 'The addresses the company can send from, with display names; marks the default sender.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () =>
        (await (await platform()).listSenders()).map((s) => ({
          address: s.address,
          displayName: s.displayName,
          domain: s.domainName,
          isDefault: s.isDefault,
        })),
    },
    {
      name: 'email.sender_add',
      module: EMAIL_MODULE_ID,
      summary: 'Add a named sender address on a verified domain.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof senderAdd>) => fact('activity_email_sender_add', { address: input.address }),
      inputSchema: senderAdd,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = senderAdd.parse(input)
        const s = await (await platform()).addSender({ address: p.address, displayName: p.displayName ?? null }, ctx.principal.id)
        return { address: s.address, displayName: s.displayName }
      },
    },
    {
      name: 'email.log_list',
      module: EMAIL_MODULE_ID,
      summary: 'Recent sent mail (recipient, subject, sender, source, status, time), newest first. Never the body.',
      auditClass: 'read',
      inputSchema: logList,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = logList.parse(input)
        const rows = await (await platform()).store.listMessages({ status: p.status, search: p.search, limit: p.limit })
        return rows.map((m) => ({
          id: m.id,
          to: m.toAddress,
          from: m.fromAddress,
          subject: m.subject,
          source: m.source,
          status: m.status,
          createdAt: m.createdAt.toISOString(),
        }))
      },
    },
    {
      name: 'email.log_get',
      module: EMAIL_MODULE_ID,
      summary: 'One sent mail with its status timeline (queued, sent, delivered, bounced with the reason, opened …). Never the body.',
      auditClass: 'read',
      inputSchema: byId,
      permission: ROLES,
      handler: async (ctx, input) => {
        const store = (await platform()).store
        const m = await store.getMessage(byId.parse(input).id)
        if (!m) return { found: false }
        const events = await store.events(m.id)
        return {
          found: true,
          id: m.id,
          to: m.toAddress,
          from: m.fromAddress,
          subject: m.subject,
          source: m.source,
          status: m.status,
          error: await wordStoredFor(ctx.principal.id, m.errorFact, m.error),
          timeline: events.map((e) => ({ status: e.status, at: e.occurredAt.toISOString(), detail: e.detail })),
        }
      },
    },
    {
      name: 'email.suppression_list',
      module: EMAIL_MODULE_ID,
      summary: 'Addresses the company never mails (hard bounces, spam complaints, manual), with the reason.',
      auditClass: 'read',
      inputSchema: suppressionList,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = suppressionList.parse(input)
        const page = await (await platform()).store.suppressionPage({
          ...(p.search ? { search: p.search } : {}),
          ...(p.reason ? { reason: p.reason } : {}),
          limit: p.limit,
          offset: p.offset,
        })
        return page.rows.map((s) => ({
          email: s.email,
          reason: s.reason,
          since: s.createdAt.toISOString(),
        }))
      },
    },
    {
      name: 'email.template_list',
      module: EMAIL_MODULE_ID,
      summary: 'The saved email templates (id, name, subject, format, description, tags, the variables each expects). Send one with email.send_template.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => {
        const t = (await platform()).templates
        const rows = await t.listTemplates()
        return Promise.all(
          rows.map(async (r) => ({ id: r.id, name: r.name, subject: r.subject, format: r.format, description: r.description, tags: r.tags, variables: await t.variablesOf(r) })),
        )
      },
    },
    {
      name: 'email.template_get',
      module: EMAIL_MODULE_ID,
      summary:
        "One template's source (subject, MJML/HTML body, layout) and the variables it expects. A builder email (format owl) also comes back as \"doc\": its shell, sections (id, key, label, html), preheader and slot values (keyed by element data-owl-id or slot name).",
      auditClass: 'read',
      inputSchema: byId,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const t = (await platform()).templates
        const r = await t.getTemplate(byId.parse(input).id)
        return {
          id: r.id,
          name: r.name,
          subject: r.subject,
          format: r.format,
          description: r.description,
          tags: r.tags,
          body: r.body,
          ...(r.format === 'owl' ? { doc: JSON.parse(r.body) as unknown } : {}),
          layoutId: r.layoutId,
          variables: await t.variablesOf(r),
        }
      },
    },
    {
      name: 'email.template_sections',
      module: EMAIL_MODULE_ID,
      summary:
        'The visual email builder\'s library, in the company brand: the base layout (the shell an owl email sits in, with its <!--owl:sections--> anchor), every section (key, name, description, html, and group: brand = the design system’s own parts, start | say | show | ask | end = its place in an email, simple = plain building blocks), the layouts a new email can start from (layouts: key for email.template_create’s start, name, what it is for), the grounds a section\'s box may stand on (grounds: token names; the design system\'s colour rules leave out the ones it keeps for one use) and the company\'s saved sections ("saved", key = the saved section id; a section taken from one keeps that key so email.section_reapply can update it). Sections declare content slots (data-owl-slot, type text|url|image|color|boolean; text slots take Markdown, image slots a public https URL or an asset path /api/mail/assets/<id> from email.asset_list). Put sections into an owl template\'s doc and save it with email.template_update.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => {
        const lib = await (await platform()).templates.owlLibrary()
        const out = (c: { key: string; name: string; description: string; html: string }) => ({
          key: c.key,
          name: c.name,
          description: c.description,
          html: c.html,
        })
        // The company's saved sections (Marketing mail › Design) are part of the library: key = their id.
        const { mailDesign } = await import('./design/live')
        const saved = (await mailDesign().listSections()).map((s) => ({ key: s.id, name: s.name, description: s.description ?? '', html: s.html }))
        const layouts = (await (await platform()).templates.owlLayouts()).map((l) => ({ key: l.key, name: l.name, use: l.use }))
        return { shell: out(lib.shell), sections: lib.sections.map((s) => ({ ...out(s), group: s.group })), saved, layouts, grounds: lib.grounds }
      },
    },
    {
      name: 'email.template_preview',
      module: EMAIL_MODULE_ID,
      summary:
        'Render a saved template the way the editor previews it (nothing is sent): subject, html, plain text, the variables still missing, MJML problems, and for a builder email (owl) the compiler issues (lint, e.g. a missing unsubscribe link). Uses the template\'s sample values unless "variables" are given.',
      auditClass: 'read',
      inputSchema: templatePreview,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = templatePreview.parse(input)
        const out = await (await platform()).templates.previewSaved(p.id, p.variables)
        return {
          subject: out.subject,
          html: out.html,
          text: out.text,
          missing: out.missing,
          problems: out.problems,
          ...(out.owl ? { issues: out.owl.issues } : {}),
        }
      },
    },
    {
      name: 'email.send_template',
      module: EMAIL_MODULE_ID,
      summary:
        'Send a saved template to one recipient with its variables (from: one of the senders, default otherwise). Fails with the list of missing variables.',
      auditClass: 'external',
      approvalRisk: 'external',
      // Recipient and template only: the rendered content stays out of the audit trail.
      activity: (input: z.infer<typeof templateSend>) => fact('activity_email_send_template', { to: input.to }),
      inputSchema: templateSend,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = templateSend.parse(input)
        return (await platform()).templates.send({
          templateId: p.templateId,
          to: p.to,
          variables: p.variables,
          source: 'agent',
          ...(p.from ? { from: p.from } : {}),
        })
      },
    },
    {
      name: 'email.contact_lists',
      module: EMAIL_MODULE_ID,
      summary: 'The contact lists (id, name, emoji, custom fields, double opt-in, how many are subscribed / waiting to confirm / unsubscribed). One list in full: email.list_get.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () =>
        (await (await platform()).audience.listLists()).map((l) => ({
          id: l.id,
          name: l.name,
          emoji: l.emoji,
          fields: l.fields,
          doubleOptIn: l.doubleOptIn,
          subscribed: l.subscribed,
          pending: l.pending,
          unsubscribed: l.unsubscribed,
        })),
    },
    {
      name: 'email.contact_add',
      module: EMAIL_MODULE_ID,
      summary:
        'Add a person to a contact list (with properties). On a double-opt-in list they get a confirmation mail first (unless emailConfirmed: they already confirmed with you); otherwise they are subscribed and the list’s running flows start for them. An address already on the list is updated, never re-subscribed once unsubscribed.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof contactAdd>) => fact('activity_email_contact_add', { email: input.email }),
      inputSchema: contactAdd,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = contactAdd.parse(input)
        const out = await (await platform()).audience.addContact(p.listId, {
          email: p.email,
          firstName: p.firstName ?? null,
          lastName: p.lastName ?? null,
          ...(p.properties ? { properties: Object.fromEntries(Object.entries(p.properties).map(([k, v]) => [k, String(v)])) } : {}),
          ...(p.subscribed !== undefined ? { subscribed: p.subscribed } : {}),
          ...(p.emailConfirmed !== undefined ? { emailConfirmed: p.emailConfirmed } : {}),
        })
        return {
          id: out.contact.id,
          email: out.contact.email,
          status: out.contact.status,
          created: out.created,
          confirmationSent: out.doiSent,
          ...(out.doiError ? { confirmationError: out.doiError } : {}),
        }
      },
    },
    {
      name: 'email.flow_list',
      module: EMAIL_MODULE_ID,
      summary: 'The email flows (automations): status, the list that starts them, how many send and wait steps, people in progress and done. The graph: email.flow_get.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () =>
        (await (await platform()).audience.listFlows()).map((f) => ({
          id: f.id,
          name: f.name,
          status: f.status,
          triggerListId: f.triggerListId,
          steps: f.nodes,
          inProgress: f.active,
          completed: f.completed,
        })),
    },
    {
      name: 'email.reputation_get',
      module: EMAIL_MODULE_ID,
      summary:
        "The company's sender reputation against Amazon SES's criteria (bounce rate: below 2% healthy, review from 5%, pause from 10%; complaint rate: review from 0.1%, pause from 0.5%): band (unjudged | healthy | watch | held | paused), whether sending is held, rates over the last 2,000 mails of 30 days, Amazon's own verdict, the flagged slices (kind of mail, sender, flow, API key), the check history and the resumes.",
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => {
        const p = await platform()
        const [view, history] = await Promise.all([p.reputation.view(), p.reputation.history(48)])
        return {
          ...reputationOut(view),
          history: history.checks.map((c) => ({
            at: c.checkedAt.toISOString(),
            band: c.band,
            recipients: c.recipients,
            bounceRate: c.bounceRate,
            complaintRate: c.complaintRate,
            amazon: c.awsStatus,
            amazonError: c.awsError,
          })),
          resumes: history.resets.map((r) => ({ at: r.createdAt.toISOString(), by: r.resetBy, reason: r.reason, band: r.band, bounceRate: r.bounceRate, complaintRate: r.complaintRate })),
        }
      },
    },
    {
      name: 'email.reputation_check',
      module: EMAIL_MODULE_ID,
      summary: "Ask Amazon SES for its reputation verdict now (account enforcement status, or the company's tenant status) and record a check.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_reputation_check'),
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => reputationOut(await (await platform()).reputation.check()),
    },
    {
      name: 'email.reputation_resume',
      module: EMAIL_MODULE_ID,
      summary:
        'Resume sending after a reputation hold, once the cause is fixed (say what was fixed). The rates then count from now; refused while Amazon itself holds the account. Admins only: the assistant cannot lift a hold.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_reputation_resume'),
      inputSchema: z.object({ reason: z.string().trim().min(1).max(500) }).strict(),
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const { reason } = z.object({ reason: z.string().trim().min(1).max(500) }).strict().parse(input)
        const out = await (await platform()).reputation.resume(ctx.principal.id, reason)
        return reputationOut(out.view)
      },
    },
    {
      name: 'email.suppression_add',
      module: EMAIL_MODULE_ID,
      summary: 'Stop all mail to an address (adds it to the suppression list).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof emailOnly>) => fact('activity_email_suppression_add', { email: input.email }),
      inputSchema: emailOnly,
      permission: ROLES,
      handler: async (ctx, input) => {
        const s = await (await platform()).suppress(emailOnly.parse(input).email, ctx.principal.id)
        return { email: s.email, reason: s.reason }
      },
    },
    {
      name: 'email.suppression_stats',
      module: EMAIL_MODULE_ID,
      summary: 'How many addresses are on the suppression list, per reason (hard bounce, spam complaint, manual).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await platform()).store.suppressionStats(),
    },
    {
      name: 'email.suppression_check',
      module: EMAIL_MODULE_ID,
      summary: 'Which of these addresses the company never mails: { address: true | false } for each.',
      auditClass: 'read',
      inputSchema: emailsInput,
      permission: ROLES,
      handler: async (_ctx, input) => (await platform()).checkSuppressed(emailsInput.parse(input).emails),
    },
    {
      name: 'email.suppression_add_many',
      module: EMAIL_MODULE_ID,
      summary: 'Stop all mail to many addresses at once (up to 10,000; an address already listed keeps its reason). Every entry must be a plain address.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof emailsInput>) => fact('activity_email_suppression_add_many', { count: input.emails.length }),
      inputSchema: emailsInput,
      permission: ROLES,
      handler: async (ctx, input) => (await platform()).suppressMany(emailsInput.parse(input).emails, ctx.principal.id),
    },
    {
      name: 'email.suppression_remove',
      module: EMAIL_MODULE_ID,
      summary: "Allow mail to an address again (removes it from the suppression list and from Amazon's account-level list).",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof emailOnly>) => fact('activity_email_suppression_remove', { email: input.email }),
      inputSchema: emailOnly,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const { email } = emailOnly.parse(input)
        await (await platform()).unsuppress(email)
        return { email, removed: true }
      },
    },
    ...createEmailManageTools(deps.platform ? { platform: deps.platform } : {}),
    ...createMailDesignTools(deps.platform ? { platform: deps.platform } : {}),
    ...createEmailWebhookTools(deps.webhooks ? { webhooks: deps.webhooks } : {}),
    ...createEmailAnalyticsTools(deps.analytics ? { analytics: deps.analytics } : {}),
    ...createEmailCampaignTools(platform),
    ...createEmailAudienceTools(deps.platform ? { platform: deps.platform } : {}),
  ]
}
