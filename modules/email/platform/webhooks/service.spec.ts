import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { KernelEvent } from '$lib/kernel/events'
import { WEBHOOK_EVENT_CATALOG, type WebhookEventDef } from './events'
import { generateWebhookSecret, unsealWebhookSecret, verifyWebhookSignature, webhookSealKey } from './secret'
import { derivedEventId, WEBHOOK_AUTO_DISABLE_THRESHOLD, WEBHOOK_MAX_ATTEMPTS, WebhookError, WebhookService } from './service'
import type { BusPosition, WebhookCallRow, WebhookEndpointRow, WebhookOutboxRow, WebhookStore } from './store'

/** Owlery's webhook-service tests, on an in-memory store (the Postgres store: service.integration.spec.ts). */

type Row = Record<string, unknown>

function memoryStore() {
  const endpoints = new Map<string, WebhookEndpointRow>()
  const calls = new Map<string, WebhookCallRow>()
  const jobs: { callId: string; maxAttempts: number; cancelled: boolean }[] = []
  const outbox: WebhookOutboxRow[] = []
  const messageEvents = new Map<string, { event: Row; message: Row }>()
  const contacts = new Map<string, Row>()
  const domains = new Map<string, Row>()
  const kernel: KernelEvent[] = []
  let position: BusPosition = { startedAt: new Date(0).toISOString(), lastTs: null, lastId: null }
  let tick = 0
  const at = () => new Date(Date.UTC(2026, 11, 10, 12, 0, tick++))

  const store: WebhookStore = {
    async listEndpoints() {
      return [...endpoints.values()].reverse()
    },
    async getEndpoint(id) {
      return endpoints.get(id) ?? null
    },
    async activeEndpoints() {
      return [...endpoints.values()].filter((e) => e.status === 'active')
    },
    async insertEndpoint(v) {
      const row = {
        id: randomUUID(),
        description: null,
        eventTypes: [],
        domains: [],
        status: 'active',
        consecutiveFailures: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
        createdAt: at(),
        updatedAt: at(),
        ...v,
      } as WebhookEndpointRow
      endpoints.set(row.id, row)
      return row
    },
    async updateEndpoint(id, patch) {
      const row = { ...endpoints.get(id)!, ...patch, updatedAt: at() } as WebhookEndpointRow
      endpoints.set(id, row)
      return row
    },
    async deleteEndpoint(id) {
      endpoints.delete(id)
      for (const [k, c] of calls) if (c.endpointId === id) calls.delete(k)
    },
    async insertCall(v) {
      if ([...calls.values()].some((c) => c.endpointId === v.endpointId && c.eventId === v.eventId)) return null
      const row = {
        id: randomUUID(),
        lastError: null,
        responseStatus: null,
        responseTimeMs: null,
        responseText: null,
        createdAt: at(),
        updatedAt: at(),
        ...v,
      } as WebhookCallRow
      calls.set(row.id, row)
      return row
    },
    async getCall(id) {
      return calls.get(id) ?? null
    },
    async updateCall(id, patch) {
      const row = { ...calls.get(id)!, ...patch, updatedAt: at() } as WebhookCallRow
      calls.set(id, row)
      return row
    },
    async listCalls(f) {
      return [...calls.values()]
        .filter((c) => (!f.endpointId || c.endpointId === f.endpointId) && (!f.status || c.status === f.status))
        .reverse()
        .slice(0, f.limit)
    },
    async callCounts(endpointId) {
      const out: Record<string, number> = {}
      for (const c of calls.values()) if (c.endpointId === endpointId) out[c.status] = (out[c.status] ?? 0) + 1
      return out
    },
    async enqueueDispatch(callId, maxAttempts) {
      if (!jobs.some((j) => j.callId === callId && !j.cancelled)) jobs.push({ callId, maxAttempts, cancelled: false })
    },
    async cancelDispatch(callId) {
      for (const j of jobs) if (j.callId === callId) j.cancelled = true
    },
    async outbox(limit) {
      return outbox.slice(0, limit)
    },
    async deleteOutbox(id) {
      const i = outbox.findIndex((r) => r.id === id)
      if (i >= 0) outbox.splice(i, 1)
    },
    async messageEvent(id) {
      return (messageEvents.get(id) as never) ?? null
    },
    async earlierEventOfStatus(messageId, status, eventId) {
      const mine = [...messageEvents.values()].filter((m) => m.message.id === messageId && m.event.status === status)
      return mine.length > 0 && mine[0]!.event.id !== eventId
    },
    async contact(id) {
      return (contacts.get(id) as never) ?? null
    },
    async listName() {
      return 'Newsletter'
    },
    async domain(id) {
      return (domains.get(id) as never) ?? null
    },
    async busPosition() {
      return position
    },
    async putBusPosition(p) {
      position = p
    },
    async kernelEventsAfter(p, types, limit) {
      const after = p.lastId ? kernel.findIndex((e) => e.id === p.lastId) + 1 : 0
      return kernel.slice(after).filter((e) => types.includes(e.type)).slice(0, limit)
    },
  }
  return { store, endpoints, calls, jobs, outbox, messageEvents, contacts, domains, kernel }
}

const key = webhookSealKey('spec-master-key')

function setup(opts: { fetch?: typeof fetch; catalog?: readonly WebhookEventDef[] } = {}) {
  const mem = memoryStore()
  const fetchMock = vi.fn(opts.fetch ?? (async () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })))
  const service = new WebhookService({
    store: mem.store,
    key: () => key,
    senderDomains: async () => ['kindred.com', 'other.com'],
    fetch: fetchMock as unknown as typeof fetch,
    ...(opts.catalog ? { catalog: opts.catalog } : {}),
  })
  return { ...mem, service, fetchMock }
}

const job = (callId: string, attempts = 1, maxAttempts = WEBHOOK_MAX_ATTEMPTS) => ({ payload: { callId }, attempts, maxAttempts })

describe('webhook secrets', () => {
  it('start with whsec_ and are sealed at rest, never in a view', async () => {
    expect(generateWebhookSecret()).toMatch(/^whsec_[0-9a-f]{64}$/)
    const { service, endpoints } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/hook', eventTypes: [] }, 'u1')
    const row = endpoints.get(w.id)!
    expect(row.sealedSecret).not.toContain('whsec_')
    expect(unsealWebhookSecret(row.sealedSecret, key)).toMatch(/^whsec_/)
    expect(JSON.stringify(w)).not.toContain('whsec_')
    expect(JSON.stringify(await service.listEndpoints())).not.toContain('whsec_')
  })

  it('rotating makes a new secret', async () => {
    const { service } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/hook', eventTypes: [] }, 'u1')
    const before = await service.revealSecret(w.id)
    await service.rotateSecret(w.id)
    expect(await service.revealSecret(w.id)).not.toBe(before)
  })
})

describe('endpoints', () => {
  it('creates an active endpoint with its events', async () => {
    const { service } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/hook', description: ' CRM ', eventTypes: ['email.sent', 'email.sent'] }, 'u1')
    expect(w).toMatchObject({ status: 'active', description: 'CRM', eventTypes: ['email.sent'] })
  })

  it('takes https addresses only, and known events only', async () => {
    const { service } = setup()
    await expect(service.createEndpoint({ url: 'http://example.com/hook', eventTypes: [] }, 'u1')).rejects.toBeInstanceOf(WebhookError)
    await expect(service.createEndpoint({ url: 'https://localhost/hook', eventTypes: [] }, 'u1')).rejects.toBeInstanceOf(WebhookError)
    await expect(service.createEndpoint({ url: 'https://example.com/hook', eventTypes: ['email.nope'] }, 'u1')).rejects.toThrow('Unknown webhook event')
  })

  it('updates the address and events', async () => {
    const { service } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/a', eventTypes: [] }, 'u1')
    const u = await service.updateEndpoint({ id: w.id, url: 'https://example.com/b', eventTypes: ['email.bounced'] })
    expect(u).toMatchObject({ url: 'https://example.com/b', eventTypes: ['email.bounced'] })
  })

  it('pauses and resumes; resuming starts the failure count over', async () => {
    const { service, store } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/a', eventTypes: [] }, 'u1')
    await store.updateEndpoint(w.id, { consecutiveFailures: 7, status: 'auto_disabled' })
    expect((await service.setStatus(w.id, 'paused')).status).toBe('paused')
    expect(await service.setStatus(w.id, 'active')).toMatchObject({ status: 'active', consecutiveFailures: 0 })
  })

  it('deletes an endpoint; a missing one is a plain error', async () => {
    const { service } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/a', eventTypes: [] }, 'u1')
    await service.deleteEndpoint(w.id)
    expect(await service.getEndpoint(w.id)).toBeNull()
    await expect(service.deleteEndpoint(w.id)).rejects.toBeInstanceOf(WebhookError)
  })
})

describe('emit / fan-out', () => {
  it('creates one call and one dispatch job per active endpoint that wants the event', async () => {
    const { service, calls, jobs, store } = setup()
    const all = await service.createEndpoint({ url: 'https://example.com/all', eventTypes: [] }, 'u1')
    const sentOnly = await service.createEndpoint({ url: 'https://example.com/sent', eventTypes: ['email.sent'] }, 'u1')
    const paused = await service.createEndpoint({ url: 'https://example.com/p', eventTypes: [] }, 'u1')
    await store.updateEndpoint(paused.id, { status: 'paused' })
    expect(await service.emit('email.bounced', { id: 'm1' })).toBe(1)
    expect(await service.emit('email.sent', { id: 'm1' })).toBe(2)
    expect([...calls.values()].map((c) => [c.endpointId, c.type])).toEqual([
      [all.id, 'email.bounced'],
      [all.id, 'email.sent'],
      [sentOnly.id, 'email.sent'],
    ])
    expect(jobs).toHaveLength(3)
    expect(jobs.every((j) => j.maxAttempts === WEBHOOK_MAX_ATTEMPTS)).toBe(true)
  })

  it('the same event id reaches an endpoint once (two app slots draining)', async () => {
    const { service, calls } = setup()
    await service.createEndpoint({ url: 'https://example.com/all', eventTypes: [] }, 'u1')
    const id = randomUUID()
    await service.emit('email.sent', {}, { eventId: id })
    await service.emit('email.sent', {}, { eventId: id })
    expect(calls.size).toBe(1)
  })

  it('an endpoint limited to sender domains gets only their events (Owlery domainIds); events without a domain go to all', async () => {
    const { service, calls } = setup()
    const only = await service.createEndpoint({ url: 'https://example.com/k', eventTypes: [], domains: ['Kindred.com'] }, 'u1')
    expect(only.domains).toEqual(['kindred.com'])
    expect(await service.emit('email.sent', {}, { domain: 'other.com' })).toBe(0)
    expect(await service.emit('email.sent', {}, { domain: 'kindred.com' })).toBe(1)
    expect(await service.emit('contact.created', {})).toBe(1)
    expect(calls.size).toBe(2)
    await expect(service.createEndpoint({ url: 'https://example.com/k', eventTypes: [], domains: ['nope.com'] }, 'u1')).rejects.toThrow('Not one of your sender domains')
  })

  it('refuses an event the catalog does not know', async () => {
    const { service } = setup()
    await expect(service.emit('email.unknown', {})).rejects.toThrow('not a webhook event')
  })

  it('a test goes to one endpoint whatever it subscribed to', async () => {
    const { service, calls, jobs } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/x', eventTypes: ['email.sent'] }, 'u1')
    const callId = await service.sendTest(w.id)
    expect(calls.get(callId)).toMatchObject({ type: 'webhook.test', status: 'pending', payload: { test: true, webhookId: w.id } })
    expect(jobs.map((j) => j.callId)).toEqual([callId])
  })
})

describe('delivery (processCall)', () => {
  it('signs and posts; a 2xx marks the call delivered and the endpoint healthy', async () => {
    const { service, calls, endpoints, fetchMock } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await service.emit('email.delivered', { id: 'm1', to: ['a@b.co'] })
    const call = [...calls.values()][0]!
    await service.processCall(job(call.id))
    expect(calls.get(call.id)).toMatchObject({ status: 'delivered', attempt: 1, responseStatus: 200, responseText: 'ok' })
    expect(endpoints.get(w.id)!.lastSuccessAt).toBeInstanceOf(Date)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.com/x')
    const headers = init.headers as Record<string, string>
    const body = init.body as string
    expect(JSON.parse(body)).toMatchObject({ id: call.eventId, type: 'email.delivered', data: { id: 'm1' }, callId: call.id, attempt: 1 })
    expect(headers['X-Eigen-Event']).toBe('email.delivered')
    expect(headers['X-Eigen-Retry']).toBe('false')
    expect(verifyWebhookSignature(await service.revealSecret(w.id), headers['X-Eigen-Timestamp']!, body, headers['X-Eigen-Signature']!)).toBe(true)
    expect(init.redirect).toBe('manual')
  })

  it('a failure before the last attempt keeps the call pending and throws (the queue retries with backoff)', async () => {
    const { service, calls } = setup({ fetch: async () => new Response('nope', { status: 500, headers: { 'content-type': 'text/plain' } }) })
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await service.emit('email.sent', {})
    const call = [...calls.values()][0]!
    await expect(service.processCall(job(call.id, 2))).rejects.toThrow('Non-2xx response: 500')
    expect(calls.get(call.id)).toMatchObject({ status: 'pending', attempt: 2, responseStatus: 500, responseText: 'nope' })
  })

  it('the last attempt marks the call failed and counts a failure in a row', async () => {
    const { service, calls, endpoints } = setup({ fetch: async () => Promise.reject(new Error('connect ECONNREFUSED')) })
    const w = await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await service.emit('email.sent', {})
    const call = [...calls.values()][0]!
    await expect(service.processCall(job(call.id, WEBHOOK_MAX_ATTEMPTS))).rejects.toThrow('ECONNREFUSED')
    expect(calls.get(call.id)).toMatchObject({ status: 'failed', lastError: 'connect ECONNREFUSED' })
    expect(endpoints.get(w.id)).toMatchObject({ consecutiveFailures: 1, status: 'active' })
  })

  it(`switches the endpoint off after ${WEBHOOK_AUTO_DISABLE_THRESHOLD} failed deliveries in a row, without throwing`, async () => {
    const { service, calls, endpoints, store } = setup({ fetch: async () => new Response('', { status: 503 }) })
    const w = await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await store.updateEndpoint(w.id, { consecutiveFailures: WEBHOOK_AUTO_DISABLE_THRESHOLD - 1 })
    await service.emit('email.sent', {})
    const call = [...calls.values()][0]!
    await expect(service.processCall(job(call.id, WEBHOOK_MAX_ATTEMPTS))).resolves.toBeUndefined()
    expect(endpoints.get(w.id)!.status).toBe('auto_disabled')
  })

  it('a paused endpoint discards its calls; a deleted call is a no-op', async () => {
    const { service, calls, fetchMock } = setup()
    const w = await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await service.emit('email.sent', {})
    await service.setStatus(w.id, 'paused')
    const call = [...calls.values()][0]!
    await service.processCall(job(call.id))
    expect(calls.get(call.id)!.status).toBe('discarded')
    await service.processCall(job(randomUUID()))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retry resets the call to attempt 0 and queues it again', async () => {
    const { service, calls, jobs, store } = setup()
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    await service.emit('email.sent', {})
    const call = [...calls.values()][0]!
    await store.updateCall(call.id, { status: 'failed', attempt: 6, lastError: 'x', responseStatus: 500 })
    await service.retryCall(call.id)
    expect(calls.get(call.id)).toMatchObject({ status: 'pending', attempt: 0, lastError: null, responseStatus: null })
    expect(jobs.filter((j) => j.callId === call.id && !j.cancelled)).toHaveLength(1)
    await expect(service.retryCall(randomUUID())).rejects.toBeInstanceOf(WebhookError)
  })
})

describe('the outbox (written by triggers) and the kernel bus', () => {
  it('a timeline entry becomes email.<status> once; a repeated status is skipped', async () => {
    const { service, calls, outbox, messageEvents } = setup()
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    const message = { id: 'msg-1', source: 'flow', status: 'delivered', fromAddress: 'news@kindred.com', toAddress: 'a@b.co', subject: 'Hi', templateId: null, contactId: 'c1', flowId: 'f1', apiKeyName: null, sesMessageId: 'ses-1' }
    const e1 = { id: randomUUID(), status: 'sent', detail: null, occurredAt: new Date('2026-12-10T10:00:00Z'), createdAt: new Date() }
    const e2 = { id: randomUUID(), status: 'sent', detail: null, occurredAt: new Date('2026-12-10T10:00:01Z'), createdAt: new Date() }
    const e3 = { id: randomUUID(), status: 'bounced', detail: { bounceType: 'Permanent', bounceSubType: 'General', diagnostic: '550' }, occurredAt: new Date(), createdAt: new Date() }
    for (const e of [e1, e2, e3]) {
      messageEvents.set(e.id, { event: e, message })
      outbox.push({ id: randomUUID(), kind: 'message_event', op: 'INSERT', refId: e.id, oldStatus: null, snapshot: null, createdAt: new Date() })
    }
    expect(await service.drainOutbox()).toBe(2)
    expect(outbox).toHaveLength(0)
    const sent = [...calls.values()].map((c) => ({ type: c.type, eventId: c.eventId, payload: c.payload as Row }))
    expect(sent.map((c) => c.type)).toEqual(['email.sent', 'email.bounced'])
    expect(sent[0]!.eventId).toBe(e1.id)
    expect(sent[1]!.payload).toMatchObject({ id: 'msg-1', kind: 'marketing', to: ['a@b.co'], bounce: { type: 'Permanent', message: '550' } })
  })

  it('contacts: created + subscribed, unsubscribed, deleted (from the snapshot, without the token)', async () => {
    const { service, calls, outbox, contacts } = setup()
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: [] }, 'u1')
    contacts.set('c1', { id: 'c1', listId: 'l1', email: 'a@b.co', status: 'unsubscribed', firstName: null, lastName: null, properties: {}, createdAt: new Date(), updatedAt: new Date() })
    const ins = { id: randomUUID(), kind: 'contact' as const, op: 'INSERT' as const, refId: 'c1', oldStatus: null, snapshot: null, createdAt: new Date() }
    const upd = { id: randomUUID(), kind: 'contact' as const, op: 'UPDATE' as const, refId: 'c1', oldStatus: 'subscribed', snapshot: null, createdAt: new Date() }
    const del = { id: randomUUID(), kind: 'contact' as const, op: 'DELETE' as const, refId: 'c1', oldStatus: 'unsubscribed', snapshot: { id: 'c1', list_id: 'l1', email: 'a@b.co', status: 'unsubscribed', created_at: '2026-12-01T00:00:00Z' }, createdAt: new Date() }
    outbox.push(ins, upd, del)
    await service.drainOutbox()
    expect([...calls.values()].map((c) => c.type)).toEqual(['contact.created', 'contact.unsubscribed', 'contact.updated', 'contact.unsubscribed', 'contact.deleted'])
    expect(([...calls.values()].at(-1)!.payload as Row).listName).toBe('Newsletter')
    expect(JSON.stringify([...calls.values()].map((c) => c.payload))).not.toContain('token')
    // Re-draining the same row gives the same event ids (an endpoint gets each once).
    expect(new Set([...calls.values()].map((c) => c.eventId)).size).toBe(5)
    expect([...calls.values()][0]!.eventId).toBe(derivedEventId(ins.id, 'contact.created'))
  })

  it('domains: verified when Amazon says SUCCESS', async () => {
    const { service, calls, outbox, domains } = setup()
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: ['domain.verified'] }, 'u1')
    domains.set('d1', { id: 'd1', name: 'kindred.com', status: 'SUCCESS', region: 'eu-west-1', createdAt: new Date(), updatedAt: new Date() })
    outbox.push({ id: randomUUID(), kind: 'domain', op: 'UPDATE', refId: 'd1', oldStatus: 'PENDING', snapshot: null, createdAt: new Date() })
    await service.drainOutbox()
    expect([...calls.values()].map((c) => [c.type, (c.payload as Row).name])).toEqual([['domain.verified', 'kindred.com']])
  })

  it('kernel-bus events the catalog mirrors (one line each) fan out in order, the position moves on', async () => {
    const catalog = [...WEBHOOK_EVENT_CATALOG, { type: 'campaign.sent', group: 'campaign' as const, kernel: 'email.campaign_sent' }]
    const { service, calls, kernel, store } = setup({ catalog })
    await service.createEndpoint({ url: 'https://example.com/x', eventTypes: ['campaign.sent'] }, 'u1')
    kernel.push(
      { id: randomUUID(), ts: '2026-12-10T10:00:00.000Z', type: 'email.campaign_sent', payload: { campaignId: 'c1' } },
      { id: randomUUID(), ts: '2026-12-10T10:00:01.000Z', type: 'tool.executed', payload: {} },
    )
    expect(await service.drainBus()).toBe(1)
    expect([...calls.values()].map((c) => [c.type, c.payload])).toEqual([['campaign.sent', { campaignId: 'c1' }]])
    expect((await store.busPosition()).lastId).toBe(kernel[0]!.id)
    expect(await service.drainBus()).toBe(0)
  })

  it('with no kernel events in the catalog the bus is not read', async () => {
    const { service, store } = setup()
    const spy = vi.spyOn(store, 'busPosition')
    expect(await service.drainBus()).toBe(0)
    expect(spy).not.toHaveBeenCalled()
  })
})
