import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KernelEvent } from '$lib/kernel/events'
import { InMemoryCursorStore, inMemoryEventBacklog, inMemoryEventFeed } from '$lib/kernel/module-host/memory'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import {
  checkSubscriptions,
  clearModuleSubscriptions,
  eventCall,
  moduleSubscriptions,
  OfficialEventDelivery,
  setModuleSubscriptions,
  type OfficialDeliveredEvent,
  type OfficialEventHandler,
} from './subscriptions'

const SINCE = Date.parse('2026-12-14T10:00:00.000Z')
const at = (s: number) => new Date(SINCE + s * 1_000).toISOString()
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function world(o: { now?: () => number; ackTimeoutMs?: number } = {}) {
  const events: KernelEvent[] = []
  const activations = new InMemoryActivationStore()
  const cursors = new InMemoryCursorStore()
  const errors: string[] = []
  const delivery = new OfficialEventDelivery({
    activations,
    cursors,
    feed: inMemoryEventFeed(events),
    backlog: inMemoryEventBacklog(events),
    now: o.now ?? (() => SINCE + 3_600_000),
    logError: (line) => errors.push(line),
    limits: { retryBaseMs: 1_000, retryMaxMs: 8_000, giveUpMs: 60_000, ackTimeoutMs: o.ackTimeoutMs ?? 5_000 },
  })
  const emit = (n: number, type: string, payload: unknown = { n }, principalId?: string) =>
    events.push({ id: uuid(n), ts: at(n), type, payload, source: 'urn:eigenenterprise:module:contacts', ...(principalId ? { principalId } : {}) })
  return { events, activations, cursors, errors, delivery, emit }
}

function subscribe(moduleId: string, handlers: Record<string, OfficialEventHandler>, ctx: unknown = { moduleId }) {
  setModuleSubscriptions(moduleId, '1.0.0', handlers, ctx, () => SINCE)
}

afterEach(() => {
  for (const s of moduleSubscriptions()) clearModuleSubscriptions(s.moduleId)
})

describe('checkSubscriptions (load time)', () => {
  it('takes handlers keyed by kernel event types, none when absent', () => {
    const h = async () => undefined
    expect(checkSubscriptions('module crm 1.0.0', undefined)).toEqual({})
    expect(Object.keys(checkSubscriptions('module crm 1.0.0', { 'contacts.created': h, 'contacts.updated': h }))).toEqual([
      'contacts.created',
      'contacts.updated',
    ])
  })

  it('refuses a type outside the kernel event catalog, naming the module and the type', () => {
    expect(() => checkSubscriptions('module crm 1.0.0', { 'contacts.renamed_everything': async () => undefined })).toThrow(
      /module crm 1\.0\.0 subscribes to the event type "contacts\.renamed_everything", which is not in the kernel event catalog/,
    )
  })

  it('refuses events that are not an object of functions', () => {
    expect(() => checkSubscriptions('m', [])).toThrow(/not an object of handlers/)
    expect(() => checkSubscriptions('m', { 'contacts.created': 'nope' })).toThrow(/events\["contacts.created"\] that is not a function/)
  })
})

describe('OfficialEventDelivery', () => {
  it('delivers its types in (ts, id) order with the envelope and the module’s own principal; nothing from before it subscribed', async () => {
    const w = world()
    w.events.push({ id: uuid(99), ts: at(-5), type: 'contacts.created', payload: { old: true } })
    w.emit(1, 'contacts.created', { n: 1 }, 'user-1')
    w.emit(2, 'members.group_created')
    w.emit(3, 'contacts.updated')
    await w.activations.set('crm', true)
    const got: { event: OfficialDeliveredEvent; ctx: unknown; principal: string; requestId: string }[] = []
    const h: OfficialEventHandler = async (event, ctx, call) => {
      got.push({ event, ctx, principal: call.principal.id, requestId: call.requestId })
    }
    subscribe('crm', { 'contacts.created': h, 'contacts.updated': h }, { moduleId: 'crm', marker: 1 })
    await w.delivery.pump('crm')
    expect(got.map((g) => g.event.id)).toEqual([uuid(1), uuid(3)])
    expect(got[0]).toEqual({
      event: { id: uuid(1), ts: at(1), type: 'contacts.created', principalId: 'user-1', source: 'urn:eigenenterprise:module:contacts', payload: { n: 1 } },
      ctx: { moduleId: 'crm', marker: 1 },
      principal: 'service:crm',
      requestId: `event:${uuid(1)}:1`,
    })
    expect(got[1]!.event.principalId).toBeNull()
    expect((await w.cursors.get('crm'))).toMatchObject({ startedAt: new Date(SINCE).toISOString(), lastId: uuid(3), attempts: 0 })
    // At-least-once, but never twice after an ack.
    await w.delivery.pump('crm')
    expect(got).toHaveLength(2)
  })

  it('a switched-off module gets nothing; switched on again it gets the backlog from its cursor', async () => {
    const w = world()
    const got: string[] = []
    subscribe('crm', { 'contacts.created': async (e) => void got.push(e.id) })
    w.emit(1, 'contacts.created')
    await w.delivery.pump('crm')
    expect(got).toEqual([])
    await w.activations.set('crm', true)
    await w.delivery.pump('crm')
    expect(got).toEqual([uuid(1)])
    await w.activations.set('crm', false)
    w.emit(2, 'contacts.created')
    w.emit(3, 'contacts.created')
    await w.delivery.pump('crm')
    expect(got).toEqual([uuid(1)])
    await w.activations.set('crm', true)
    await w.delivery.pump('crm')
    expect(got).toEqual([uuid(1), uuid(2), uuid(3)])
  })

  it('a failing handler is retried with backoff, holds only its own module, and is logged and shown', async () => {
    let now = SINCE + 3_600_000
    const w = world({ now: () => now })
    await w.activations.set('crm', true)
    await w.activations.set('other', true)
    let fail = true
    const crm: string[] = []
    const other: string[] = []
    subscribe('crm', {
      'contacts.created': async (e) => {
        if (fail) throw new Error('crm table locked')
        crm.push(e.id)
      },
    })
    subscribe('other', { 'contacts.created': async (e) => void other.push(e.id) })
    w.emit(1, 'contacts.created')
    w.emit(2, 'contacts.created')

    await w.delivery.pump('crm')
    await w.delivery.pump('other')
    expect(crm).toEqual([])
    expect(other).toEqual([uuid(1), uuid(2)])
    expect(w.errors).toHaveLength(1)
    expect(w.errors[0]).toMatch(/official module crm 1\.0\.0: its contacts\.created handler failed on event .*001 \(attempt 1\)/)

    // Not due yet: no second attempt.
    await w.delivery.pump('crm')
    expect(w.errors).toHaveLength(1)
    const [status] = (await w.delivery.status()).filter((s) => s.id === 'crm')
    expect(status).toMatchObject({
      types: ['contacts.created'],
      active: true,
      waiting: 2,
      waitingCapped: false,
      oldestWaitingAt: at(1),
      failing: { attempts: 1, error: 'crm table locked', nextAttemptAt: new Date(now + 1_000).toISOString() },
      dropped: 0,
    })

    now += 1_000
    await w.delivery.pump('crm')
    expect(w.errors).toHaveLength(2)
    expect((await w.cursors.get('crm'))?.attempts).toBe(2)

    fail = false
    now += 2_000
    await w.delivery.pump('crm')
    expect(crm).toEqual([uuid(1), uuid(2)])
    expect((await w.delivery.status()).find((s) => s.id === 'crm')).toMatchObject({ waiting: 0, failing: null, lastDeliveredAt: at(2) })
  })

  it('after failing for the give-up time the event is dropped, counted and logged loudly; the next one is delivered', async () => {
    let now = SINCE + 3_600_000
    const w = world({ now: () => now })
    await w.activations.set('crm', true)
    const got: string[] = []
    subscribe('crm', {
      'contacts.created': async (e) => {
        if (e.id === uuid(1)) throw new Error('poison')
        got.push(e.id)
      },
    })
    w.emit(1, 'contacts.created')
    w.emit(2, 'contacts.created')
    await w.delivery.pump('crm')
    now += 60_000
    await w.delivery.pump('crm')
    expect(w.errors.at(-1)).toMatch(/DROPPED event .*001 \(contacts\.created\) for official module crm 1\.0\.0 after 2 attempts.*poison/)
    expect(got).toEqual([uuid(2)])
    expect((await w.delivery.status())[0]).toMatchObject({ dropped: 1, failing: null, waiting: 0 })
  })

  it('a handler that hangs past the ack timeout is a failed attempt, not a stuck module', async () => {
    const w = world({ ackTimeoutMs: 20 })
    await w.activations.set('crm', true)
    subscribe('crm', { 'contacts.created': () => new Promise<void>(() => undefined) })
    w.emit(1, 'contacts.created')
    await w.delivery.pump('crm')
    expect(w.errors[0]).toMatch(/handler failed/)
    expect((await w.cursors.get('crm'))?.lastError).toMatch(/did not finish within 20 ms/)
  })

  it('a module whose subscriptions were cleared (unloaded) gets nothing more', async () => {
    const w = world()
    await w.activations.set('crm', true)
    const h = vi.fn(async () => undefined)
    subscribe('crm', { 'contacts.created': h })
    clearModuleSubscriptions('crm')
    w.emit(1, 'contacts.created')
    await w.delivery.pump('crm')
    expect(h).not.toHaveBeenCalled()
    expect(await w.delivery.status()).toEqual([])
  })

  it('setting no handlers clears the module', () => {
    subscribe('crm', { 'contacts.created': async () => undefined })
    setModuleSubscriptions('crm', '1.0.1', {}, {})
    expect(moduleSubscriptions()).toEqual([])
  })
})

describe('eventCall', () => {
  it('is the module’s service principal, the request id naming the event and the attempt', () => {
    expect(eventCall('crm', uuid(7), 3)).toEqual({
      principal: { id: 'service:crm', kind: 'service', roles: ['agent'] },
      requestId: `event:${uuid(7)}:3`,
    })
  })
})
