import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
import { KernelError } from '$lib/kernel/errors'
import { isDirectHuman } from '$lib/kernel/principals'
import type { ToolDescriptor } from '$lib/kernel/types'
import { WEBHOOK_CALL_STATUSES } from '$lib/server/db/email.schema'
import { EMAIL_MODULE_ID } from '../../manifest'
import type { WebhookService } from './service'

/**
 * Outbound webhooks as registry tools (Email › Setup › Webhooks; ui-parity): everything the pages do, for
 * the `ee` CLI, MCP and the agent. Reads are free; changes wait on the approval gate. The signing secret is
 * never in a tool result except email.webhook_secret_reveal, which only a person at their own keyboard can
 * call (the agent reads text an attacker can influence; it never holds the key that makes a delivery look
 * genuine).
 */

export type EmailWebhookToolDeps = { webhooks?: () => WebhookService }

const ROLES = { roles: ['admin', 'agent'] }

export function createEmailWebhookTools(deps: EmailWebhookToolDeps = {}): ToolDescriptor[] {
  const webhooks = async (): Promise<WebhookService> => {
    if (deps.webhooks) return deps.webhooks()
    const { mailWebhooks } = await import('../service')
    return mailWebhooks()
  }

  const byId = z.object({ id: z.uuid() }).strict()
  const create = z
    .object({
      url: z.string().min(1).max(2000),
      description: z.string().max(500).optional(),
      /** Empty or left out = every event. */
      eventTypes: z.array(z.string()).max(100).default([]),
      /** Sender domains whose events it gets (email.domain_list names); empty or left out = every domain. */
      domains: z.array(z.string().max(253)).max(100).default([]),
    })
    .strict()
  const update = z
    .object({
      id: z.uuid(),
      url: z.string().min(1).max(2000).optional(),
      description: z.string().max(500).nullable().optional(),
      eventTypes: z.array(z.string()).max(100).optional(),
      domains: z.array(z.string().max(253)).max(100).optional(),
    })
    .strict()
  const setStatus = z.object({ id: z.uuid(), status: z.enum(['active', 'paused']) }).strict()
  const calls = z
    .object({
      id: z.uuid().optional(),
      status: z.enum(WEBHOOK_CALL_STATUSES).optional(),
      limit: z.number().int().min(1).max(100).default(30),
      /** createdAt of the last delivery of the previous page. */
      before: z.iso.datetime({ offset: true }).optional(),
    })
    .strict()
  const callId = z.object({ callId: z.uuid() }).strict()

  return [
    {
      name: 'email.webhook_events',
      module: EMAIL_MODULE_ID,
      summary: 'The events a webhook can subscribe to (email.sent, email.bounced, contact.unsubscribed, domain.verified …), grouped.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await webhooks()).subscribableEvents().map((e) => ({ type: e.type, group: e.group })),
    },
    {
      name: 'email.webhook_list',
      module: EMAIL_MODULE_ID,
      summary: 'The outbound webhooks: endpoint address, the events each gets (empty = all), status (active, paused, auto_disabled) and the last success and failure.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await webhooks()).listEndpoints(),
    },
    {
      name: 'email.webhook_get',
      module: EMAIL_MODULE_ID,
      summary: 'One outbound webhook with its delivery counts per status (pending, delivered, failed …). Never its secret.',
      auditClass: 'read',
      inputSchema: byId,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const w = await (await webhooks()).getEndpoint(byId.parse(input).id)
        return w ? { found: true, ...w } : { found: false }
      },
    },
    {
      name: 'email.webhook_calls',
      module: EMAIL_MODULE_ID,
      summary: "The delivery log, newest first: each event sent to a webhook with its status, attempt, the endpoint's HTTP status and time. `id` narrows to one webhook.",
      auditClass: 'read',
      inputSchema: calls,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = calls.parse(input)
        return (await webhooks()).listCalls({
          ...(p.id ? { endpointId: p.id } : {}),
          ...(p.status ? { status: p.status } : {}),
          limit: p.limit,
          ...(p.before ? { before: new Date(p.before) } : {}),
        })
      },
    },
    {
      name: 'email.webhook_call_get',
      module: EMAIL_MODULE_ID,
      summary: "One delivery: the JSON that was sent, the endpoint's answer (first 4 KiB) and the error, if any.",
      auditClass: 'read',
      inputSchema: callId,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const c = await (await webhooks()).getCall(callId.parse(input).callId)
        return c ? { found: true, ...c } : { found: false }
      },
    },
    {
      name: 'email.webhook_secret_reveal',
      module: EMAIL_MODULE_ID,
      summary: "A webhook's signing secret (whsec_…), for a person to paste into their receiver. Human only: the agent never reads it back.",
      auditClass: 'read',
      inputSchema: byId,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        if (!isDirectHuman(ctx.principal)) {
          throw new KernelError(
            'permission_denied',
            "email.webhook_secret_reveal shows a signing secret; only a person can read it (Email › Setup › Webhooks, the webhook's page)",
          )
        }
        const { id } = byId.parse(input)
        return { id, secret: await (await webhooks()).revealSecret(id) }
      },
    },
    {
      name: 'email.webhook_create',
      module: EMAIL_MODULE_ID,
      summary:
        'Register an https endpoint that gets a signed POST for each chosen mail event (eventTypes from email.webhook_events; empty = all), optionally only for some sender domains. The signing secret is made here; a person reads it with email.webhook_secret_reveal.',
      auditClass: 'mutate',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof create>) => fact('activity_email_webhook_create', { host: hostOf(input.url) }),
      inputSchema: create,
      permission: ROLES,
      handler: async (ctx, input) => {
        const p = create.parse(input)
        return (await webhooks()).createEndpoint(
          { url: p.url, description: p.description ?? null, eventTypes: p.eventTypes, domains: p.domains },
          ctx.principal.id,
        )
      },
    },
    {
      name: 'email.webhook_update',
      module: EMAIL_MODULE_ID,
      summary: "Change a webhook's address, description, events or sender domains (an empty list = all).",
      auditClass: 'mutate',
      approvalRisk: 'external',
      activity: () => fact('activity_email_webhook_update'),
      inputSchema: update,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = update.parse(input)
        return (await webhooks()).updateEndpoint({
          id: p.id,
          ...(p.url === undefined ? {} : { url: p.url }),
          ...(p.description === undefined ? {} : { description: p.description }),
          ...(p.eventTypes === undefined ? {} : { eventTypes: p.eventTypes }),
          ...(p.domains === undefined ? {} : { domains: p.domains }),
        })
      },
    },
    {
      name: 'email.webhook_set_status',
      module: EMAIL_MODULE_ID,
      summary: 'Pause a webhook (its pending deliveries are dropped) or resume it (also one switched off after 30 failures in a row).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof setStatus>) => fact(input.status === 'active' ? 'activity_email_webhook_set_status_active' : 'activity_email_webhook_set_status_paused'),
      inputSchema: setStatus,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = setStatus.parse(input)
        return (await webhooks()).setStatus(p.id, p.status)
      },
    },
    {
      name: 'email.webhook_rotate_secret',
      module: EMAIL_MODULE_ID,
      summary: "Give a webhook a new signing secret; the old one stops working at once (the receiver needs the new one: email.webhook_secret_reveal).",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_webhook_rotate_secret'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (_ctx, input) => (await webhooks()).rotateSecret(byId.parse(input).id),
    },
    {
      name: 'email.webhook_test',
      module: EMAIL_MODULE_ID,
      summary: 'Send a webhook.test event to one webhook now; the result shows in its delivery log (email.webhook_calls).',
      auditClass: 'mutate',
      approvalRisk: 'external',
      activity: () => fact('activity_email_webhook_test'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (_ctx, input) => ({ callId: await (await webhooks()).sendTest(byId.parse(input).id) }),
    },
    {
      name: 'email.webhook_retry',
      module: EMAIL_MODULE_ID,
      summary: 'Deliver one logged event again from the first attempt (a failed one, or any to resend).',
      auditClass: 'mutate',
      approvalRisk: 'external',
      activity: () => fact('activity_email_webhook_retry'),
      inputSchema: callId,
      permission: ROLES,
      handler: async (_ctx, input) => ({ callId: await (await webhooks()).retryCall(callId.parse(input).callId) }),
    },
    {
      name: 'email.webhook_delete',
      module: EMAIL_MODULE_ID,
      summary: 'Remove a webhook with its delivery log; its pending deliveries are dropped.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_email_webhook_delete'),
      inputSchema: byId,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const { id } = byId.parse(input)
        await (await webhooks()).deleteEndpoint(id)
        return { id, deleted: true }
      },
    },
  ]
}

/** The host only, for the activity line (an address can carry a token in its path or query). */
function hostOf(raw: string): string {
  try {
    return new URL(raw).host
  } catch {
    return 'an endpoint'
  }
}
