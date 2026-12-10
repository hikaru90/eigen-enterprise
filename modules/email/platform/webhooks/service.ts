import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { WebhookCallStatus, WebhookEndpointStatus } from '$lib/server/db/email.schema'
import { postWebhook, WebhookHttpError, type WebhookBody } from './deliver'
import { endpointCoversDomain, endpointWants, kernelWebhookEvents, SUBSCRIBABLE_WEBHOOK_EVENTS, WEBHOOK_EVENT_CATALOG, WEBHOOK_EVENT_VERSION, type WebhookEventDef } from './events'
import { contactEventTypes, contactPayload, domainEventTypes, domainPayload, messageEventPayload } from './payloads'
import { generateWebhookSecret, sealWebhookSecret, unsealWebhookSecret } from './secret'
import type { WebhookCallRow, WebhookEndpointRow, WebhookOutboxRow, WebhookStore } from './store'

/**
 * Outbound webhooks (ported from Owlery's webhook-service): endpoints with the events they want, a sealed
 * signing secret, signed deliveries retried with backoff on the email job queue (mail_jobs, kind
 * WEBHOOK_DISPATCH_JOB), the delivery log, test deliveries, pause/resume and secret rotation.
 *
 * Events reach the endpoints three ways, all ending in `fanOut`: the outbox the database triggers write
 * (every sent-mail timeline entry, contact and domain change — drainOutbox), the kernel event bus
 * (events.ts `kernel` entries — drainBus), and `emit` for a caller in this process.
 */

export const WEBHOOK_MAX_ATTEMPTS = 6
/** Deliveries that failed for good in a row before the endpoint is switched off (Owlery's threshold). */
export const WEBHOOK_AUTO_DISABLE_THRESHOLD = 30
const DRAIN_BATCH = 200

/** Something the owner did wrong or must do first; the message is shown as is. */
export class WebhookError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookError'
  }
}

export type WebhookServiceDeps = {
  store: WebhookStore
  /** The company's sender domain names (a webhook may be limited to some of them). */
  senderDomains: () => Promise<string[]>
  /** The sealing key (TENANT_MASTER_KEY-derived, secret.ts). */
  key: () => Buffer
  fetch: typeof fetch
  now?: () => Date
  catalog?: readonly WebhookEventDef[]
}

export type WebhookEndpointView = {
  id: string
  url: string
  description: string | null
  eventTypes: string[]
  /** Sender domains whose events it gets; empty = every domain. */
  domains: string[]
  status: WebhookEndpointStatus
  consecutiveFailures: number
  lastSuccessAt: string | null
  lastFailureAt: string | null
  createdAt: string
}

export type WebhookCallView = {
  id: string
  endpointId: string
  eventId: string
  type: string
  status: WebhookCallStatus
  attempt: number
  lastError: string | null
  responseStatus: number | null
  responseTimeMs: number | null
  createdAt: string
  updatedAt: string
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export function endpointView(r: WebhookEndpointRow): WebhookEndpointView {
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    eventTypes: r.eventTypes,
    domains: r.domains,
    status: r.status,
    consecutiveFailures: r.consecutiveFailures,
    lastSuccessAt: iso(r.lastSuccessAt),
    lastFailureAt: iso(r.lastFailureAt),
    createdAt: r.createdAt.toISOString(),
  }
}

export function callView(c: WebhookCallRow): WebhookCallView {
  return {
    id: c.id,
    endpointId: c.endpointId,
    eventId: c.eventId,
    type: c.type,
    status: c.status,
    attempt: c.attempt,
    lastError: c.lastError,
    responseStatus: c.responseStatus,
    responseTimeMs: c.responseTimeMs,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }
}

/** A stable event id for the n-th event one outbox row means (re-draining the row gives the same ids). */
export function derivedEventId(base: string, type: string): string {
  const h = createHash('sha256').update(`${base}:${type}`).digest('hex')
  const variant = (8 | (parseInt(h[16]!, 16) & 3)).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const webhookUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain })

/** The endpoint address: https only (a signing secret over plain http is readable on the way). */
export function parseWebhookUrl(raw: string): string {
  const url = raw.trim()
  const parsed = webhookUrl.safeParse(url)
  if (!parsed.success) throw new WebhookError('Enter the full https:// address of your endpoint, for example https://example.com/webhooks/mail.')
  return url
}

export type DispatchJob = { payload: Record<string, unknown>; attempts: number; maxAttempts: number }

export class WebhookService {
  private readonly catalog: readonly WebhookEventDef[]

  constructor(private readonly deps: WebhookServiceDeps) {
    this.catalog = deps.catalog ?? WEBHOOK_EVENT_CATALOG
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  get store(): WebhookStore {
    return this.deps.store
  }

  private normalizeEventTypes(types: readonly string[]): string[] {
    const known = new Set(this.catalog.filter((e) => e.group !== 'webhook').map((e) => e.type))
    const unknown = types.filter((t) => !known.has(t))
    if (unknown.length > 0) throw new WebhookError(`Unknown webhook event: ${unknown.join(', ')}.`)
    return [...new Set(types)]
  }

  private async normalizeDomains(domains: readonly string[]): Promise<string[]> {
    const wanted = [...new Set(domains.map((d) => d.trim().toLowerCase()).filter((d) => d.length > 0))]
    if (wanted.length === 0) return []
    const known = new Set(await this.deps.senderDomains())
    const unknown = wanted.filter((d) => !known.has(d))
    if (unknown.length > 0) throw new WebhookError(`Not one of your sender domains: ${unknown.join(', ')}.`)
    return wanted
  }

  private async mustEndpoint(id: string): Promise<WebhookEndpointRow> {
    const row = await this.deps.store.getEndpoint(id)
    if (!row) throw new WebhookError('That webhook does not exist (any more).')
    return row
  }

  // ─── endpoints ─────────────────────────────────────────────────────────────

  /** The events an endpoint can choose, for the pages and the tools. */
  subscribableEvents(): readonly WebhookEventDef[] {
    return this.catalog === WEBHOOK_EVENT_CATALOG ? SUBSCRIBABLE_WEBHOOK_EVENTS : this.catalog.filter((e) => e.group !== 'webhook')
  }

  async listEndpoints(): Promise<WebhookEndpointView[]> {
    return (await this.deps.store.listEndpoints()).map(endpointView)
  }

  async getEndpoint(id: string): Promise<(WebhookEndpointView & { deliveries: Record<string, number> }) | null> {
    const row = await this.deps.store.getEndpoint(id)
    if (!row) return null
    return { ...endpointView(row), deliveries: await this.deps.store.callCounts(id) }
  }

  async createEndpoint(
    input: { url: string; description?: string | null; eventTypes: readonly string[]; domains?: readonly string[] },
    createdBy: string,
  ): Promise<WebhookEndpointView> {
    const row = await this.deps.store.insertEndpoint({
      url: parseWebhookUrl(input.url),
      description: input.description?.trim() || null,
      eventTypes: this.normalizeEventTypes(input.eventTypes),
      domains: await this.normalizeDomains(input.domains ?? []),
      sealedSecret: sealWebhookSecret(generateWebhookSecret(), this.deps.key()),
      status: 'active',
      createdBy,
    })
    return endpointView(row)
  }

  async updateEndpoint(input: {
    id: string
    url?: string
    description?: string | null
    eventTypes?: readonly string[]
    domains?: readonly string[]
  }): Promise<WebhookEndpointView> {
    await this.mustEndpoint(input.id)
    const row = await this.deps.store.updateEndpoint(input.id, {
      ...(input.url === undefined ? {} : { url: parseWebhookUrl(input.url) }),
      ...(input.description === undefined ? {} : { description: input.description?.trim() || null }),
      ...(input.eventTypes === undefined ? {} : { eventTypes: this.normalizeEventTypes(input.eventTypes) }),
      ...(input.domains === undefined ? {} : { domains: await this.normalizeDomains(input.domains) }),
    })
    return endpointView(row)
  }

  /** Pause or resume; resuming (also an auto-disabled endpoint) starts the failure count over. */
  async setStatus(id: string, status: 'active' | 'paused'): Promise<WebhookEndpointView> {
    await this.mustEndpoint(id)
    const row = await this.deps.store.updateEndpoint(id, { status, ...(status === 'active' ? { consecutiveFailures: 0 } : {}) })
    return endpointView(row)
  }

  /** A new signing secret; the old one stops working at once. */
  async rotateSecret(id: string): Promise<WebhookEndpointView> {
    await this.mustEndpoint(id)
    const row = await this.deps.store.updateEndpoint(id, { sealedSecret: sealWebhookSecret(generateWebhookSecret(), this.deps.key()) })
    return endpointView(row)
  }

  /** The signing secret in clear, for a person to copy into their receiver (never for the agent: the tool is human only). */
  async revealSecret(id: string): Promise<string> {
    return unsealWebhookSecret((await this.mustEndpoint(id)).sealedSecret, this.deps.key())
  }

  async deleteEndpoint(id: string): Promise<void> {
    await this.mustEndpoint(id)
    await this.deps.store.deleteEndpoint(id)
  }

  // ─── deliveries ────────────────────────────────────────────────────────────

  async listCalls(f: { endpointId?: string; status?: WebhookCallStatus; limit: number; before?: Date }): Promise<WebhookCallView[]> {
    return (await this.deps.store.listCalls(f)).map(callView)
  }

  async getCall(id: string): Promise<(WebhookCallView & { payload: unknown; responseText: string | null }) | null> {
    const c = await this.deps.store.getCall(id)
    return c ? { ...callView(c), payload: c.payload, responseText: c.responseText } : null
  }

  private async enqueue(callId: string): Promise<void> {
    await this.deps.store.enqueueDispatch(callId, WEBHOOK_MAX_ATTEMPTS, this.now())
  }

  /** A test event to one endpoint (whatever it subscribed to). Returns the call id. */
  async sendTest(endpointId: string): Promise<string> {
    const endpoint = await this.mustEndpoint(endpointId)
    const eventId = randomUUID()
    const call = await this.deps.store.insertCall({
      endpointId: endpoint.id,
      eventId,
      type: 'webhook.test',
      payload: { test: true, webhookId: endpoint.id, sentAt: this.now().toISOString() },
      status: 'pending',
      attempt: 0,
    })
    if (!call) throw new Error('webhook test call collided with an existing event id')
    await this.enqueue(call.id)
    return call.id
  }

  /** Delivers a call again from attempt 1 (a failed one, or any the owner wants to resend). */
  async retryCall(callId: string): Promise<string> {
    const call = await this.deps.store.getCall(callId)
    if (!call) throw new WebhookError('That delivery does not exist (any more).')
    await this.deps.store.cancelDispatch(call.id)
    await this.deps.store.updateCall(call.id, {
      status: 'pending',
      attempt: 0,
      lastError: null,
      responseStatus: null,
      responseTimeMs: null,
      responseText: null,
    })
    await this.enqueue(call.id)
    return call.id
  }

  /**
   * One event to every active endpoint that wants it: a call row each (once per endpoint per event id) and
   * its dispatch job. Returns how many endpoints got it.
   */
  async fanOut(
    event: { eventId: string; type: string; data: unknown; domain?: string | null },
    endpoints?: readonly WebhookEndpointRow[],
  ): Promise<number> {
    let n = 0
    for (const endpoint of endpoints ?? (await this.deps.store.activeEndpoints())) {
      if (endpoint.status !== 'active' || !endpointWants(endpoint.eventTypes, event.type)) continue
      if (!endpointCoversDomain(endpoint.domains, event.domain ?? null)) continue
      const call = await this.deps.store.insertCall({
        endpointId: endpoint.id,
        eventId: event.eventId,
        type: event.type,
        payload: event.data,
        status: 'pending',
        attempt: 0,
      })
      if (!call) continue
      await this.enqueue(call.id)
      n += 1
    }
    return n
  }

  /** For a caller in this process: an event of the catalog, now. */
  async emit(type: string, data: unknown, opts: { eventId?: string; domain?: string | null } = {}): Promise<number> {
    if (!this.catalog.some((e) => e.type === type)) throw new Error(`emit: "${type}" is not a webhook event (modules/email/platform/webhooks/events.ts)`)
    return this.fanOut({ eventId: opts.eventId ?? randomUUID(), type, data, domain: opts.domain ?? null })
  }

  /** The events one outbox row means (none when its row is already gone, or it repeats a status). */
  async eventsOf(row: WebhookOutboxRow): Promise<{ eventId: string; type: string; data: unknown; domain: string | null }[]> {
    const store = this.deps.store
    if (row.kind === 'message_event') {
      const found = await store.messageEvent(row.refId)
      if (!found) return []
      // Only the first entry of each status is an event (the send path and SES both report "sent").
      if (await store.earlierEventOfStatus(found.message.id, found.event.status, found.event.id, found.event.createdAt)) return []
      const p = messageEventPayload(found.message, found.event)
      const from = found.message.fromAddress
      return p ? [{ eventId: found.event.id, ...p, domain: from.slice(from.lastIndexOf('@') + 1).toLowerCase() }] : []
    }
    if (row.kind === 'contact') {
      const live = row.op === 'DELETE' ? null : await store.contact(row.refId)
      const source: Record<string, unknown> | null = row.op === 'DELETE' ? row.snapshot : live
      if (!source) return []
      const listId = (live?.listId ?? source.list_id) as string | undefined
      const data = contactPayload(source, listId ? await store.listName(listId) : null)
      return contactEventTypes(row.op, (data.status as string | null) ?? null, row.oldStatus).map((type) => ({
        eventId: derivedEventId(row.id, type),
        type,
        data,
        domain: null,
      }))
    }
    const live = row.op === 'DELETE' ? null : await store.domain(row.refId)
    const source: Record<string, unknown> | null = row.op === 'DELETE' ? row.snapshot : live
    if (!source) return []
    const data = domainPayload(source)
    return domainEventTypes(row.op, (data.status as string | null) ?? null, row.oldStatus).map((type) => ({
      eventId: derivedEventId(row.id, type),
      type,
      data,
      domain: typeof data.name === 'string' ? data.name.toLowerCase() : null,
    }))
  }

  /** Turns the outbox (written by triggers) into deliveries; a row whose events fail to build stays for the next tick. */
  async drainOutbox(limit = DRAIN_BATCH): Promise<number> {
    const rows = await this.deps.store.outbox(limit)
    if (rows.length === 0) return 0
    const endpoints = await this.deps.store.activeEndpoints()
    let n = 0
    for (const row of rows) {
      try {
        if (endpoints.length > 0) {
          for (const event of await this.eventsOf(row)) n += await this.fanOut(event, endpoints)
        }
        await this.deps.store.deleteOutbox(row.id)
      } catch (err) {
        console.error('[email] webhook outbox row failed', { id: row.id, kind: row.kind, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return n
  }

  /** The kernel-bus events the catalog mirrors, in order after the stored position. */
  async drainBus(limit = DRAIN_BATCH): Promise<number> {
    const mirrored = kernelWebhookEvents(this.catalog)
    if (mirrored.size === 0) return 0
    const store = this.deps.store
    const position = await store.busPosition()
    const events = await store.kernelEventsAfter(position, [...mirrored.keys()], limit)
    if (events.length === 0) return 0
    const endpoints = await store.activeEndpoints()
    let n = 0
    for (const e of events) {
      const type = mirrored.get(e.type)
      if (type) n += await this.fanOut({ eventId: e.id, type, data: e.payload }, endpoints)
    }
    const last = events[events.length - 1]!
    await store.putBusPosition({ ...position, lastTs: last.ts, lastId: last.id })
    return n
  }

  /** One pass on the email tick, before the job queue runs (so new deliveries go out in the same pass). */
  async tick(): Promise<{ outbox: number; bus: number }> {
    const outbox = await this.drainOutbox()
    let bus = 0
    try {
      bus = await this.drainBus()
    } catch (err) {
      console.error('[email] webhook bus drain failed', { error: err instanceof Error ? err.message : String(err) })
    }
    return { outbox, bus }
  }

  /**
   * The WEBHOOK_DISPATCH_JOB handler (Owlery's processWebhookCall): signs and POSTs, records the outcome,
   * and throws on failure so the job queue retries with backoff — unless this failure switched the
   * endpoint off. A paused endpoint's calls are discarded.
   */
  async processCall(job: DispatchJob): Promise<void> {
    const callId = job.payload.callId
    if (typeof callId !== 'string') throw new Error('webhook_dispatch job without callId')
    const store = this.deps.store
    const call = await store.getCall(callId)
    if (!call) return
    const endpoint = await store.getEndpoint(call.endpointId)
    if (!endpoint) return
    const attempt = job.attempts
    if (endpoint.status !== 'active') {
      await store.updateCall(call.id, { status: 'discarded', attempt })
      return
    }
    await store.updateCall(call.id, { status: 'in_progress', attempt })
    const body: WebhookBody = {
      id: call.eventId,
      type: call.type,
      version: WEBHOOK_EVENT_VERSION,
      createdAt: call.createdAt.toISOString(),
      data: call.payload,
      callId: call.id,
      attempt,
    }
    try {
      const secret = unsealWebhookSecret(endpoint.sealedSecret, this.deps.key())
      const out = await postWebhook(this.deps.fetch, { url: endpoint.url, secret, body })
      await store.updateCall(call.id, {
        status: 'delivered',
        attempt,
        responseStatus: out.responseStatus,
        responseTimeMs: out.responseTimeMs,
        responseText: out.responseText,
        lastError: null,
      })
      await store.updateEndpoint(endpoint.id, { consecutiveFailures: 0, lastSuccessAt: this.now() })
    } catch (error) {
      const isFinal = attempt >= job.maxAttempts
      let autoDisabled = false
      if (isFinal) {
        const consecutiveFailures = endpoint.consecutiveFailures + 1
        autoDisabled = consecutiveFailures >= WEBHOOK_AUTO_DISABLE_THRESHOLD
        await store.updateEndpoint(endpoint.id, {
          lastFailureAt: this.now(),
          consecutiveFailures,
          ...(autoDisabled ? { status: 'auto_disabled' as const } : {}),
        })
      } else {
        await store.updateEndpoint(endpoint.id, { lastFailureAt: this.now() })
      }
      const http = error instanceof WebhookHttpError ? error : null
      await store.updateCall(call.id, {
        status: isFinal ? 'failed' : 'pending',
        attempt,
        lastError: error instanceof Error ? error.message : 'Unknown webhook error',
        responseStatus: http?.statusCode ?? null,
        responseTimeMs: http?.responseTimeMs ?? null,
        responseText: http?.responseText ?? null,
      })
      if (autoDisabled) return
      throw error
    }
  }
}
