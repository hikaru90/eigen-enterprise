import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { WEBHOOK_CALL_STATUSES, type WebhookCallStatus } from '$lib/server/db/email.schema'
import { emailPlatform, mailWebhooks } from '../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

const PAGE = 30

/**
 * One webhook (Email › Setup › Webhooks): its address and events (edit), pause / resume, a test event, the
 * signing secret (shown to a person on request, rotated), and the delivery log with each delivery's JSON and
 * the endpoint's answer (?call=<id>), retry per delivery. Every action is an email.webhook_* tool.
 */
export const load: PageServerLoad = async ({ locals, params, url }) => {
  await requireMember(locals)
  const webhooks = mailWebhooks()
  const webhook = await webhooks.getEndpoint(params.id)
  if (!webhook) error(404, 'That webhook does not exist (any more).')
  const rawStatus = url.searchParams.get('status') ?? ''
  const status = (WEBHOOK_CALL_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as WebhookCallStatus) : undefined
  const beforeRaw = url.searchParams.get('before')
  const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw) : undefined
  const calls = await webhooks.listCalls({ endpointId: webhook.id, ...(status ? { status } : {}), ...(before ? { before } : {}), limit: PAGE + 1 })
  const page = calls.slice(0, PAGE)
  const callId = url.searchParams.get('call')
  const call = callId ? await webhooks.getCall(callId) : null
  return {
    webhook,
    events: webhooks.subscribableEvents().map((e) => ({ type: e.type, group: e.group })),
    domains: (await emailPlatform().store.listDomains()).map((d) => d.name),
    calls: page,
    older: calls.length > PAGE ? page[page.length - 1]!.createdAt : null,
    filter: { status: status ?? '' },
    call: call && call.endpointId === webhook.id ? call : null,
  }
}

export const actions: Actions = {
  save: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    const eventTypes = form.getAll('eventTypes').filter((v): v is string => typeof v === 'string')
    const domains = form.getAll('domains').filter((v): v is string => typeof v === 'string')
    return act('save', 'Changing a webhook', async () => {
      await mailWebhooks().updateEndpoint({ id: params.id, url: field(form, 'url'), description: field(form, 'description') || null, eventTypes, domains })
      return {}
    })
  },
  status: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const status = field(await request.formData(), 'status') === 'active' ? 'active' : 'paused'
    return act('status', status === 'active' ? 'Resuming a webhook' : 'Pausing a webhook', async () => {
      await mailWebhooks().setStatus(params.id, status)
      return {}
    })
  },
  test: async ({ locals, params }) => {
    await requireAdmin(locals)
    return act('test', 'Sending a test event to a webhook', async () => ({ callId: await mailWebhooks().sendTest(params.id) }))
  },
  reveal: async ({ locals, params }) => {
    await requireAdmin(locals)
    return act('reveal', "Showing a webhook's signing secret", async () => ({ secret: await mailWebhooks().revealSecret(params.id) }))
  },
  rotate: async ({ locals, params }) => {
    await requireAdmin(locals)
    return act('rotate', "Rotating a webhook's signing secret", async () => {
      const webhooks = mailWebhooks()
      await webhooks.rotateSecret(params.id)
      return { secret: await webhooks.revealSecret(params.id) }
    })
  },
  retry: async ({ locals, request }) => {
    await requireAdmin(locals)
    const callId = field(await request.formData(), 'callId')
    return act('retry', 'Retrying a webhook delivery', async () => ({ callId: await mailWebhooks().retryCall(callId) }))
  },
  delete: async ({ locals, params }) => {
    await requireAdmin(locals)
    const out = await act('delete', 'Removing a webhook', async () => {
      await mailWebhooks().deleteEndpoint(params.id)
      return {}
    })
    if ('ok' in out && out.ok) redirect(303, '/m/email/webhooks')
    return out
  },
}
