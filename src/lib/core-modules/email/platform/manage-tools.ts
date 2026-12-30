import type { EmailPlatform } from './service'
import { fact } from '$lib/i18n/stored-fact'
import { flowGraph, flowSteps } from './flows/engine'
import { z } from 'zod'
import type { BoughtDomain } from '$lib/domains/contract'
import type { ToolDescriptor } from '$lib/kernel/types'
import { CONTACT_STATUSES } from '$lib/server/db/email-contacts.schema'
import { LAYOUT_FORMATS, TEMPLATE_FORMATS } from '$lib/server/db/email.schema'
import { EMAIL_MODULE_ID } from '../manifest'
import { EMAIL_LAYOUT_KEYS } from './templates/owl/sections'
import { EmailPlatformError } from './service'

/**
 * UI parity for the Email pages (src/lib/kernel/ui-parity.ts): every change the
 * Email › Domains, Layouts, Templates, Marketing, Senders and Setup pages make,
 * as a registry tool calling the same service method with the same arguments.
 * The caller acts as themselves (ROLES = the pages' admin gate); every change
 * waits on the approval gate (EMAIL_PLATFORM_WRITE_TOOLS).
 */

export type EmailManageToolDeps = {
  platform?: () => EmailPlatform
  /** This server's absolute origin (the pages pass url.origin); production reads ORIGIN. */
  origin?: () => Promise<string>
  /** A member's sign-in address (the template test goes there); null for a non-member principal. */
  memberEmail?: (userId: string) => Promise<string | null>
  /** The company's bought domains (managed box); production asks the domains API, [] without one. */
  bought?: () => Promise<BoughtDomain[]>
}

const ROLES = { roles: ['admin', 'agent'] }

/** The route's limit: the os request body (ee/src/body-limit.ts OS_BODY_SIZE_LIMIT, 110M). */
export const LIST_IMPORT_MAX_CHARS = 110 * 1024 * 1024

async function envOrigin(): Promise<string> {
  const { env } = await import('$env/dynamic/private')
  const origin = env.ORIGIN?.trim()
  if (!origin) throw new Error('ORIGIN is not set: Amazon SES needs the public address of this server to reach it')
  return new URL(origin).origin
}

async function dbMemberEmail(userId: string): Promise<string | null> {
  const { eq } = await import('drizzle-orm')
  const { authDb } = await import('$lib/server/db/auth-db')
  const { user } = await import('$lib/server/db/auth.schema')
  const [row] = await authDb.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1)
  return row?.email ?? null
}

async function liveBought(): Promise<BoughtDomain[]> {
  const { domainsFromEnv } = await import('$lib/server/domains/env')
  const { domainsClient } = await import('$lib/server/domains/client')
  const config = domainsFromEnv()
  return config ? domainsClient(config).list() : []
}

export function createEmailManageTools(deps: EmailManageToolDeps = {}): ToolDescriptor[] {
  const platform = async (): Promise<EmailPlatform> => {
    if (deps.platform) return deps.platform()
    const { emailPlatform } = await import('./service')
    return emailPlatform()
  }
  const origin = deps.origin ?? envOrigin
  const memberEmail = deps.memberEmail ?? dbMemberEmail
  const bought = deps.bought ?? liveBought

  const byId = z.object({ id: z.uuid() }).strict()
  const onOff = z.object({ id: z.uuid(), on: z.boolean() }).strict()
  const named = z.object({ name: z.string().min(1).max(200) }).strict()
  const layoutSave = z.object({ id: z.uuid(), name: z.string().min(1).max(200), format: z.enum(LAYOUT_FORMATS), body: z.string() }).strict()
  const templateTags = z.array(z.string().max(40)).max(20)
  const templateCreate = z
    .object({
      name: z.string().min(1).max(200),
      layoutId: z.uuid().optional(),
      format: z.enum(TEMPLATE_FORMATS).optional(),
      description: z.string().max(2000).nullable().optional(),
      tags: templateTags.optional(),
      start: z.enum(['brand', ...EMAIL_LAYOUT_KEYS]).optional(),
    })
    .strict()
  const templateDraft = z
    .object({
      id: z.uuid(),
      name: z.string().min(1).max(200),
      subject: z.string(),
      format: z.enum(TEMPLATE_FORMATS),
      body: z.string(),
      textBody: z.string().optional(),
      layoutId: z.uuid().optional(),
      sampleVariables: z.record(z.string(), z.string()).default({}),
      description: z.string().max(2000).nullable().optional(),
      tags: templateTags.optional(),
    })
    .strict()
  const flowCreate = z.object({ name: z.string().min(1).max(200), listId: z.uuid().optional() }).strict()
  const flowSave = z
    .object({
      id: z.uuid(),
      name: z.string().min(1).max(200),
      listId: z.uuid().optional(),
      /** Owlery's canvas graph (as email.flow_get returns it) … */
      graph: flowGraph.optional(),
      /** … or a plain step list, saved as the chain trigger → steps → end. */
      steps: flowSteps.optional(),
    })
    .strict()
    .refine((f) => (f.graph === undefined) !== (f.steps === undefined), 'Give either graph or steps.')
  const flowStatus = z.object({ id: z.uuid(), status: z.enum(['active', 'paused']) }).strict()
  const listCreate = z
    .object({
      name: z.string().min(1).max(200),
      doubleOptIn: z.boolean().default(false),
      emoji: z.string().max(16).optional(),
      /** Custom fields: contact property names usable as {{ name }} in mail. */
      fields: z.array(z.string().max(64)).max(50).optional(),
    })
    .strict()
  const listSave = z
    .object({
      id: z.uuid(),
      name: z.string().min(1).max(200).optional(),
      description: z.string().max(2000).optional(),
      doubleOptIn: z.boolean().optional(),
      publicSignup: z.boolean().optional(),
      emoji: z.string().max(16).nullable().optional(),
      fields: z.array(z.string().max(64)).max(50).optional(),
    })
    .strict()
  const listImport = z.object({ listId: z.uuid(), csv: z.string().min(1).max(LIST_IMPORT_MAX_CHARS) }).strict()
  const listContacts = z.object({ listId: z.uuid(), status: z.enum(CONTACT_STATUSES).optional() }).strict()
  const senderAddress = z.object({ address: z.string().trim().toLowerCase().pipe(z.email()) }).strict()
  const none = z.object({}).strict()

  const draftOf = (p: z.infer<typeof templateDraft>) => ({
    name: p.name,
    subject: p.subject,
    format: p.format,
    body: p.body,
    textBody: p.textBody || null,
    layoutId: p.layoutId ?? null,
    sampleVariables: p.sampleVariables,
    ...(p.description !== undefined ? { description: p.description } : {}),
    ...(p.tags !== undefined ? { tags: p.tags } : {}),
  })

  const senderId = async (address: string): Promise<string> => {
    const s = await (await platform()).store.getSenderByAddress(address)
    if (!s) throw new EmailPlatformError(`${address} is not one of the senders (email.sender_list).`)
    return s.id
  }

  const write = (
    t: Omit<ToolDescriptor, 'module' | 'auditClass' | 'approvalRisk' | 'permission'> & { destructive?: boolean; external?: boolean },
  ): ToolDescriptor => {
    const { destructive, external, ...rest } = t
    return { ...rest, module: EMAIL_MODULE_ID, auditClass: 'mutate', approvalRisk: destructive ? 'destructive' : external ? 'external' : 'internal', permission: ROLES }
  }

  return [
    // ── Domains ────────────────────────────────────────────────────────────
    write({
      name: 'email.domain_delete',
      summary: 'Remove a sender domain (also at Amazon SES). Refused while mailbox addresses still use it.',
      destructive: true,
      activity: () => fact('activity_email_domain_delete'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).deleteDomain(id)
        return { id, removed: true }
      },
    }),
    write({
      name: 'email.domain_set_receiving',
      summary:
        "Receive mail on a verified domain (on) or stop (off). Turning it on means the domain's MX records must point at Amazon, so mail goes to the company's mailboxes. The first domain also sets receiving up at Amazon.",
      activity: (input: z.infer<typeof onOff>) => fact(input.on ? 'activity_email_domain_set_receiving_on' : 'activity_email_domain_set_receiving_off'),
      inputSchema: onOff,
      handler: async (_ctx, input) => {
        const p = onOff.parse(input)
        const out = await (await platform()).setDomainReceiving(p.id, p.on, await origin())
        return { receiving: out.domain.receiving, receivingError: out.receivingError }
      },
    }),
    write({
      name: 'email.domain_set_tracking',
      summary: 'Open and click tracking for mail sent from a domain, on or off.',
      activity: (input: z.infer<typeof onOff>) => fact(input.on ? 'activity_email_domain_set_tracking_on' : 'activity_email_domain_set_tracking_off'),
      inputSchema: onOff,
      handler: async (_ctx, input) => {
        const p = onOff.parse(input)
        return { tracking: (await (await platform()).setDomainTracking(p.id, p.on)).tracking }
      },
    }),

    // ── Layouts ────────────────────────────────────────────────────────────
    write({
      name: 'email.layout_create',
      summary: 'Create a mail layout (the brand wrapper templates render inside), started from the brand.',
      activity: (input: z.infer<typeof named>) => fact('activity_email_layout_create', { name: input.name }),
      inputSchema: named,
      handler: async (ctx, input) => ({
        id: (await (await platform()).templates.createLayout(named.parse(input).name, ctx.principal.id)).id,
      }),
    }),
    write({
      name: 'email.layout_update',
      summary: 'Save a mail layout: name, format (mjml|html) and source with its {{ content }} slot.',
      activity: (input: z.infer<typeof layoutSave>) => fact('activity_email_layout_update', { name: input.name }),
      inputSchema: layoutSave,
      handler: async (_ctx, input) => {
        const p = layoutSave.parse(input)
        await (await platform()).templates.updateLayout(p.id, { name: p.name, format: p.format, body: p.body })
        return { id: p.id, saved: true }
      },
    }),
    write({
      name: 'email.layout_delete',
      summary: 'Delete a mail layout. Refused while templates use it.',
      destructive: true,
      activity: () => fact('activity_email_layout_delete'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).templates.deleteLayout(id)
        return { id, removed: true }
      },
    }),

    // ── Templates ──────────────────────────────────────────────────────────
    write({
      name: 'email.template_create',
      summary:
        'Create a mail template (optional description: what it is for, the builder AI’s default brief; optional tags): MJML inside a layout (layoutId) or standalone, or format "owl" — an email for the visual builder (Email › Marketing mail › Emails), in the brand. start picks what it begins with: brand (the design system’s own email layout), news, newsletter, invitation, welcome, letter or empty (logo and footer; email.template_sections lists them); without it, the design system’s layout or a heading, a paragraph, a button and the unsubscribe footer. owl takes no layoutId. Edit it with email.template_update.',
      activity: (input: z.infer<typeof templateCreate>) => fact('activity_email_template_create', { name: input.name }),
      inputSchema: templateCreate,
      handler: async (ctx, input) => {
        const p = templateCreate.parse(input)
        const t = await (await platform()).templates.createTemplate(
          {
            name: p.name,
            layoutId: p.layoutId ?? null,
            ...(p.format ? { format: p.format } : {}),
            ...(p.description !== undefined ? { description: p.description } : {}),
            ...(p.tags ? { tags: p.tags } : {}),
            ...(p.start ? { start: p.start } : {}),
          },
          ctx.principal.id,
        )
        return { id: t.id }
      },
    }),
    write({
      name: 'email.template_update',
      summary:
        'Save a mail template: name, subject, format (mjml|html|owl), body, optional text body and layout, sample variable values, and (left out = unchanged) its description and tags. For format "owl" (the visual builder) the body is the builder document as a JSON string — {"owl":"v1","shell","sections":[{id,key,label,html}],"preheader","slotValues"} as email.template_get returns it in "doc"; sections come from email.template_sections; owl takes no layout.',
      activity: (input: z.infer<typeof templateDraft>) => fact('activity_email_template_update', { name: input.name }),
      inputSchema: templateDraft,
      handler: async (_ctx, input) => {
        const p = templateDraft.parse(input)
        await (await platform()).templates.updateTemplate(p.id, draftOf(p))
        return { id: p.id, saved: true }
      },
    }),
    write({
      name: 'email.template_send_test',
      summary: "Save the template draft, then send it with its sample values to the calling person's own sign-in address (never anyone else).",
      activity: () => fact('activity_email_template_send_test'),
      inputSchema: templateDraft,
      handler: async (ctx, input) => {
        const p = templateDraft.parse(input)
        const to = await memberEmail(ctx.principal.id)
        if (!to) throw new EmailPlatformError('A test goes to your own address, and this caller has no email address: run it as a member.')
        const t = (await platform()).templates
        await t.updateTemplate(p.id, draftOf(p))
        const out = await t.sendTest(p.id, to)
        return { sentTo: to, status: out.status }
      },
    }),
    write({
      name: 'email.template_delete',
      summary: 'Delete a mail template.',
      destructive: true,
      activity: () => fact('activity_email_template_delete'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).templates.deleteTemplate(id)
        return { id, removed: true }
      },
    }),

    // ── Flows ──────────────────────────────────────────────────────────────
    write({
      name: 'email.flow_create',
      summary: 'Create an email flow (a draft automation), optionally started by people joining a list.',
      activity: (input: z.infer<typeof flowCreate>) => fact('activity_email_flow_create', { name: input.name }),
      inputSchema: flowCreate,
      handler: async (ctx, input) => {
        const p = flowCreate.parse(input)
        const f = await (await platform()).audience.createFlow({ name: p.name, triggerListId: p.listId ?? null }, ctx.principal.id)
        return { id: f.id }
      },
    }),
    write({
      name: 'email.flow_update',
      summary:
        'Save an email flow: name, the list that starts it, and either its graph (the canvas: nodes trigger, sendEmail {templateId, from?, subject?}, wait {amount, unit}, end; edges source → target, one way on per node, no loop — as email.flow_get returns it) or a plain step list (send {templateId, from?, subject?} / wait {amount, unit}), saved as a chain. Checked on save.',
      activity: (input: z.infer<typeof flowSave>) => fact('activity_email_flow_update', { name: input.name }),
      inputSchema: flowSave,
      handler: async (_ctx, input) => {
        const p = flowSave.parse(input)
        await (await platform()).audience.updateFlow(p.id, {
          name: p.name,
          triggerListId: p.listId ?? null,
          ...(p.graph ? { graph: p.graph } : { steps: p.steps }),
        })
        return { id: p.id, saved: true }
      },
    }),
    write({
      name: 'email.flow_set_status',
      // Starting a flow mails the people on its list: an external act.
      external: true,
      summary: 'Start (active) or pause an email flow.',
      activity: (input: z.infer<typeof flowStatus>) => fact(input.status === 'active' ? 'activity_email_flow_set_status_active' : 'activity_email_flow_set_status_paused'),
      inputSchema: flowStatus,
      handler: async (_ctx, input) => {
        const p = flowStatus.parse(input)
        return { status: (await (await platform()).audience.setFlowStatus(p.id, p.status)).status }
      },
    }),
    write({
      name: 'email.flow_delete',
      summary: 'Delete an email flow and the people in progress in it.',
      destructive: true,
      activity: () => fact('activity_email_flow_delete'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).audience.deleteFlow(id)
        return { id, removed: true }
      },
    }),

    // ── Contact lists ──────────────────────────────────────────────────────
    write({
      name: 'email.list_create',
      summary: 'Create a contact list (double opt-in: new people confirm by mail first).',
      activity: (input: z.infer<typeof listCreate>) => fact('activity_email_list_create', { name: input.name }),
      inputSchema: listCreate,
      handler: async (ctx, input) => {
        const p = listCreate.parse(input)
        return {
          id: (await (await platform()).audience.createList({ name: p.name, doubleOptIn: p.doubleOptIn, emoji: p.emoji ?? null, fields: p.fields ?? [] }, ctx.principal.id)).id,
        }
      },
    }),
    write({
      name: 'email.list_update',
      summary:
        "A contact list's settings: name, emoji, description, double opt-in, public sign-up, custom fields (contact property names usable as {{ name }} in mail). Fields left out stay as they are.",
      activity: (input: z.infer<typeof listSave>) => (input.name ? fact('activity_email_list_update_named', { name: input.name }) : fact('activity_email_list_update')),
      inputSchema: listSave,
      handler: async (_ctx, input) => {
        const p = listSave.parse(input)
        await (await platform()).audience.updateList(p.id, {
          ...(p.name !== undefined ? { name: p.name } : {}),
          ...(p.description !== undefined ? { description: p.description || null } : {}),
          ...(p.doubleOptIn !== undefined ? { doubleOptIn: p.doubleOptIn } : {}),
          ...(p.publicSignup !== undefined ? { publicSignup: p.publicSignup } : {}),
          ...(p.emoji !== undefined ? { emoji: p.emoji } : {}),
          ...(p.fields !== undefined ? { fields: p.fields } : {}),
        })
        return { id: p.id, saved: true }
      },
    }),
    write({
      name: 'email.list_import',
      summary:
        'Import people into a list from CSV text (one per line: email, first name, last name; comma, semicolon or tab). A header line starting with "email" names the columns: firstName, lastName, and any other column becomes a contact property of that name (the list\'s custom fields). They are subscribed directly. Returns added, updated and the invalid lines.',
      activity: () => fact('activity_email_list_import'),
      inputSchema: listImport,
      handler: async (_ctx, input) => {
        const p = listImport.parse(input)
        return (await platform()).audience.importContacts(p.listId, p.csv)
      },
    }),
    {
      name: 'email.list_contacts',
      module: EMAIL_MODULE_ID,
      summary: 'The people on a contact list (id, email, name, status), optionally only one status.',
      auditClass: 'read',
      inputSchema: listContacts,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = listContacts.parse(input)
        return (await (await platform()).audience.contacts(p.listId, p.status)).map((c) => ({
          id: c.id,
          email: c.email,
          firstName: c.firstName,
          lastName: c.lastName,
          status: c.status,
        }))
      },
    },
    write({
      name: 'email.contact_remove',
      summary: 'Remove a person from a contact list (the id from email.list_contacts).',
      destructive: true,
      activity: () => fact('activity_email_contact_remove'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).audience.removeContact(id)
        return { id, removed: true }
      },
    }),
    write({
      name: 'email.list_delete',
      summary: 'Delete a contact list and the people on it.',
      destructive: true,
      activity: () => fact('activity_email_list_delete'),
      inputSchema: byId,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await platform()).audience.deleteList(id)
        return { id, removed: true }
      },
    }),

    // ── Senders ────────────────────────────────────────────────────────────
    write({
      name: 'email.sender_set_default',
      summary:
        "Make an address the default sender (sign-in codes go out from it). Own Amazon SES: one of the senders. eigenEnterprise Mail (managed): any address on one of the company's domains; ready says whether Amazon has verified it yet.",
      activity: (input: z.infer<typeof senderAddress>) => fact('activity_email_sender_set_default', { address: input.address.trim().toLowerCase() }),
      inputSchema: senderAddress,
      handler: async (ctx, input) => {
        const { address } = senderAddress.parse(input)
        const p = await platform()
        if ((await p.owlery.mode()) !== 'managed') {
          await p.setDefaultSender(await senderId(address), ctx.principal.id)
          return { address, ready: true }
        }
        // The managed box's rule (src/lib/server/onboarding/managed-sender.ts): a mail domain, or a bought one on its way.
        const domain = address.slice(address.lastIndexOf('@') + 1)
        const mail = (await p.listDomains()).find((d) => d.name === domain)
        if (!mail && !(await bought()).some((d) => d.name === domain && d.state !== 'failed')) {
          throw new EmailPlatformError(`${domain} is not one of the company’s domains yet. Buy or connect it first.`)
        }
        await p.owlery.setDefaultSender(address, ctx.principal.id)
        return { address, ready: mail?.sendable ?? false }
      },
    }),
    write({
      name: 'email.sender_remove',
      summary: 'Remove a sender address. Refused for the default sender: make another the default first.',
      destructive: true,
      activity: (input: z.infer<typeof senderAddress>) => fact('activity_email_sender_remove', { address: input.address.trim().toLowerCase() }),
      inputSchema: senderAddress,
      handler: async (_ctx, input) => {
        const { address } = senderAddress.parse(input)
        await (await platform()).deleteSender(await senderId(address))
        return { address, removed: true }
      },
    }),

    // ── Setup at Amazon ────────────────────────────────────────────────────
    write({
      name: 'email.setup_events',
      summary: "Wire Amazon SES delivery events to this server (SNS topic, configuration sets, subscription). Safe to re-run; returns the events status.",
      activity: () => fact('activity_email_setup_events'),
      inputSchema: none,
      handler: async () => ({ events: (await (await platform()).owlery.setupEvents(await origin())).eventsStatus }),
    }),
    write({
      name: 'email.setup_receiving',
      summary: 'Set up receiving mail at Amazon SES (bucket, topic, subscription, rule set and rules). Own SES only; safe to re-run.',
      activity: () => fact('activity_email_setup_receiving'),
      inputSchema: none,
      handler: async () => ({ receiving: (await (await platform()).setupReceiving(await origin())).receivingStatus }),
    }),
  ]
}
