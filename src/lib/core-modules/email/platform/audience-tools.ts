import type { EmailPlatform } from './service'
import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import { CONTACT_STATUSES } from '$lib/server/db/email-contacts.schema'
import { EMAIL_MODULE_ID } from '../manifest'
import { BULK_MAX, type ContactRow, type ListView } from './flows/service'

/**
 * Owlery's contact books, contacts and flow canvas as registry tools (CLI, MCP
 * and the agent reach what Marketing mail › Lists and Flows and the v1 API do):
 * a list's custom fields, its confirmation mail, a contact's properties and
 * subscription, bulk add / remove, the flow graph, and moving a scheduled mail.
 * Reads are free; every change waits on the approval gate (tool-names.ts).
 */

export type EmailAudienceToolDeps = { platform?: () => EmailPlatform }

const ROLES = { roles: ['admin', 'agent'] }

const property = z.union([z.string().max(10_000), z.number(), z.boolean()])
const properties = z.record(z.string().max(64), property)

/** A contact as the tools and the v1 API show it. */
export function contactOut(c: ContactRow) {
  return {
    id: c.id,
    listId: c.listId,
    email: c.email,
    firstName: c.firstName,
    lastName: c.lastName,
    properties: c.properties,
    status: c.status,
    subscribed: c.status === 'subscribed',
    unsubscribeReason: c.unsubscribeReason,
    confirmedAt: c.confirmedAt?.toISOString() ?? null,
    confirmationSentAt: c.confirmationSentAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }
}

/** A list as the tools and the v1 API show it. */
export function listOut(l: ListView) {
  return {
    id: l.id,
    name: l.name,
    emoji: l.emoji,
    description: l.description,
    fields: l.fields,
    properties: l.properties,
    doubleOptIn: l.doubleOptIn,
    publicSignup: l.publicSignup,
    confirmationMail: { from: l.doiFrom, subject: l.doiSubject, templateId: l.doiTemplateId },
    contactCount: l.total,
    subscribed: l.subscribed,
    pending: l.pending,
    unsubscribed: l.unsubscribed,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  }
}

export function createEmailAudienceTools(deps: EmailAudienceToolDeps = {}): ToolDescriptor[] {
  const platform = async (): Promise<EmailPlatform> => {
    if (deps.platform) return deps.platform()
    const { emailPlatform } = await import('./service')
    return emailPlatform()
  }

  const byId = z.object({ id: z.uuid() }).strict()
  const listGet = z.object({ id: z.uuid() }).strict()
  const listDuplicate = z.object({ id: z.uuid() }).strict()
  const confirmation = z
    .object({
      listId: z.uuid(),
      from: z.email().nullable().optional(),
      subject: z.string().max(998).nullable().optional(),
      templateId: z.uuid().nullable().optional(),
    })
    .strict()
  const confirmationTemplate = z.object({ listId: z.uuid() }).strict()
  const contactSearch = z
    .object({
      listId: z.uuid(),
      search: z.string().max(200).optional(),
      status: z.enum(CONTACT_STATUSES).optional(),
      limit: z.number().int().min(1).max(500).default(50),
      cursor: z.string().max(500).optional(),
    })
    .strict()
  const contactUpdate = z
    .object({
      id: z.uuid(),
      email: z.email().optional(),
      firstName: z.string().max(200).nullable().optional(),
      lastName: z.string().max(200).nullable().optional(),
      properties: properties.optional(),
      subscribed: z.boolean().optional(),
    })
    .strict()
  const bulkContact = z
    .object({
      email: z.string().max(320),
      firstName: z.string().max(200).optional(),
      lastName: z.string().max(200).optional(),
      properties: properties.optional(),
      subscribed: z.boolean().optional(),
      emailConfirmed: z.boolean().optional(),
    })
    .strict()
  const bulkAdd = z.object({ listId: z.uuid(), contacts: z.array(bulkContact).min(1).max(BULK_MAX) }).strict()
  const bulkRemove = z
    .object({
      listId: z.uuid(),
      ids: z.array(z.uuid()).min(1).max(BULK_MAX).optional(),
      emails: z.array(z.string().max(320)).min(1).max(BULK_MAX).optional(),
    })
    .strict()
    .refine((b) => (b.ids === undefined) !== (b.emails === undefined), 'Give either ids or emails.')
  const reschedule = z.object({ id: z.uuid(), at: z.iso.datetime({ offset: true }) }).strict()

  const write = (
    t: Omit<ToolDescriptor, 'module' | 'auditClass' | 'approvalRisk' | 'permission'> & { destructive?: boolean; external?: boolean },
  ): ToolDescriptor => {
    const { destructive, external, ...rest } = t
    return { ...rest, module: EMAIL_MODULE_ID, auditClass: 'mutate', approvalRisk: destructive ? 'destructive' : external ? 'external' : 'internal', permission: ROLES }
  }
  const read = (t: Omit<ToolDescriptor, 'module' | 'auditClass' | 'permission'>): ToolDescriptor => ({
    ...t,
    module: EMAIL_MODULE_ID,
    auditClass: 'read',
    permission: ROLES,
  })

  return [
    // ── Flows ──────────────────────────────────────────────────────────────
    read({
      name: 'email.flow_get',
      summary:
        'One email flow: status, the list that starts it, its graph (nodes: trigger, sendEmail {templateId, from?, subject?}, wait {amount, unit}, end; edges source → target, one way on per node), the people in it (where each is) and what happened (log).',
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        const a = (await platform()).audience
        const flow = await a.getFlow(id)
        const [enrollments, log] = await Promise.all([a.enrollments(id), a.flowLog(id)])
        return {
          id: flow.id,
          name: flow.name,
          status: flow.status,
          triggerListId: flow.triggerListId,
          graph: flow.parsedGraph,
          people: enrollments.map((e) => ({
            email: e.email,
            status: e.status,
            nodeId: e.currentNodeId,
            waitUntil: e.waitUntil?.toISOString() ?? null,
          })),
          log: log.map((l) => ({ event: l.event, nodeId: l.stepId, detail: l.detail, at: l.createdAt.toISOString() })),
        }
      },
    }),

    // ── Lists (Owlery's contact books) ─────────────────────────────────────
    read({
      name: 'email.list_get',
      summary:
        "One contact list: name, emoji, description, custom fields (contact properties usable as {{ name }} in mail), double opt-in, public sign-up, the confirmation mail (sender, subject, template) and the counts.",
      inputSchema: listGet,
      handler: async (_ctx, input) => listOut(await (await platform()).audience.getListView(listGet.parse(input).id)),
    }),
    write({
      name: 'email.list_duplicate',
      summary: 'Copy a contact list with all its settings (custom fields, double opt-in, confirmation mail), without its people.',
      activity: () => fact('activity_email_list_duplicate'),
      inputSchema: listDuplicate,
      handler: async (ctx, input) => {
        const l = await (await platform()).audience.duplicateList(listDuplicate.parse(input).id, ctx.principal.id)
        return { id: l.id, name: l.name }
      },
    }),
    write({
      name: 'email.list_set_confirmation',
      summary:
        "A double-opt-in list's confirmation mail: sender (one of the senders; null = default), subject (null = the template's or the built-in one; {{ variables }} work) and template (any template with {{ confirm_url }} in it, e.g. a builder email; null = the built-in mail). Fields left out stay.",
      activity: () => fact('activity_email_list_set_confirmation'),
      inputSchema: confirmation,
      handler: async (_ctx, input) => {
        const p = confirmation.parse(input)
        const a = (await platform()).audience
        const list = await a.getList(p.listId)
        const saved = await a.setDoubleOptInMail(p.listId, {
          from: p.from === undefined ? list.doiFrom : p.from,
          subject: p.subject === undefined ? list.doiSubject : p.subject,
          templateId: p.templateId === undefined ? list.doiTemplateId : p.templateId,
        })
        return { listId: saved.id, from: saved.doiFrom, subject: saved.doiSubject, templateId: saved.doiTemplateId }
      },
    }),
    write({
      name: 'email.list_confirmation_template_create',
      summary:
        "Make a builder (owl) email for a list's confirmation mail — heading, a line, a Confirm button to {{ confirm_url }}, footer, in the brand — and use it. Design it further with email.template_update.",
      activity: () => fact('activity_email_list_confirmation_template_create'),
      inputSchema: confirmationTemplate,
      handler: async (ctx, input) => (await platform()).audience.createDoubleOptInTemplate(confirmationTemplate.parse(input).listId, ctx.principal.id),
    }),

    // ── Contacts ───────────────────────────────────────────────────────────
    read({
      name: 'email.contact_search',
      summary:
        'A page of the people on a list, newest first: search by address, filter by status (pending | subscribed | unsubscribed). Each with properties and subscription; pass nextCursor back for the next page.',
      inputSchema: contactSearch,
      handler: async (_ctx, input) => {
        const p = contactSearch.parse(input)
        const page = await (await platform()).audience.searchContacts(p)
        return { contacts: page.items.map(contactOut), nextCursor: page.nextCursor }
      },
    }),
    read({
      name: 'email.contact_get',
      summary: 'One person on a contact list: address, names, properties, status and when they confirmed.',
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const c = await (await platform()).audience.getContact(byId.parse(input).id)
        return c ? { found: true, ...contactOut(c) } : { found: false }
      },
    }),
    write({
      name: 'email.contact_update',
      summary:
        'Change a person on a list: address, names, properties (merged; "" removes one) and the subscription (true re-subscribes and starts the list\'s running flows for them, false unsubscribes).',
      activity: () => fact('activity_email_contact_update'),
      inputSchema: contactUpdate,
      handler: async (_ctx, input) => {
        const { id, properties: props, ...rest } = contactUpdate.parse(input)
        const c = await (await platform()).audience.updateContact(id, {
          ...rest,
          ...(props ? { properties: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, String(v)])) } : {}),
        })
        return contactOut(c)
      },
    }),
    write({
      name: 'email.contact_resend_confirmation',
      // Mails the person.
      external: true,
      summary: 'Send a person who has not confirmed yet the confirmation mail again (the link then works for another 7 days).',
      activity: () => fact('activity_email_contact_resend_confirmation'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const c = await (await platform()).audience.resendConfirmation(byId.parse(input).id)
        return { email: c.email, sentAt: c.confirmationSentAt?.toISOString() ?? null }
      },
    }),
    write({
      name: 'email.contacts_bulk_add',
      // Double-opt-in lists mail each new person.
      external: true,
      summary:
        'Add up to 1000 people to a list in the background, each like email.contact_add (properties, subscribed: false to store unsubscribed, emailConfirmed: true when they already confirmed with you — no confirmation mail).',
      activity: (input: z.infer<typeof bulkAdd>) => fact('activity_email_contacts_bulk_add', { count: input.contacts.length }),
      inputSchema: bulkAdd,
      handler: async (_ctx, input) => {
        const p = bulkAdd.parse(input)
        return (await platform()).audience.bulkAddContacts(
          p.listId,
          p.contacts.map(({ properties, ...c }) => ({ ...c, ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)])) } : {}) })),
        )
      },
    }),
    write({
      name: 'email.contacts_bulk_remove',
      destructive: true,
      summary: 'Remove up to 1000 people from a list, by contact id or by address. Returns how many went.',
      activity: () => fact('activity_email_contacts_bulk_remove'),
      inputSchema: bulkRemove,
      handler: async (_ctx, input) => {
        const p = bulkRemove.parse(input)
        const removed = await (await platform()).audience.bulkRemoveContacts(p.listId, p.ids ? { ids: p.ids } : { emails: p.emails! })
        return { removed }
      },
    }),

    // ── Scheduled mail ─────────────────────────────────────────────────────
    write({
      name: 'email.log_reschedule',
      summary: 'Move a scheduled mail (status scheduled in email.log_list) to another time, at most 30 days ahead.',
      activity: () => fact('activity_email_log_reschedule'),
      inputSchema: reschedule,
      handler: async (_ctx, input) => {
        const p = reschedule.parse(input)
        await (await platform()).rescheduleScheduled(p.id, new Date(p.at))
        return { id: p.id, scheduledAt: new Date(p.at).toISOString() }
      },
    }),
  ]
}
