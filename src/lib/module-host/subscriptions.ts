import type { RegistryCall } from '../../../contracts/sdk/official/module'
import { moduleServicePrincipal } from '../../../contracts/sdk/official/events'
import { isCoreEventType } from '$lib/kernel/event-catalog'
import type { KernelEvent } from '$lib/kernel/events'
import { advancedCursor, cursorErrorText, newCursor, retriedCursor } from '$lib/kernel/module-host/delivery'
import type { EventBacklog, EventCursor, EventCursorStore, EventFeed } from '$lib/kernel/module-host/types'
import type { ActivationStore } from '$lib/kernel/modules'

/**
 * Event subscriptions of the official modules (plan/phase-crm.md C0): a module's definition names
 * handlers by kernel event type (`events`, contracts/sdk/official/module.ts ModuleEventHandler) and
 * this delivers kernel_events to them, in process, with the company modules' machinery
 * (plan/phase-upgrades-u2.md §4.4): one cursor per module in kernel_module_event_cursor (official
 * and company module ids never collide: a company module is `x-…`, which the core refuses), the
 * (ts, id)-ordered feed, the cursor arithmetic of $lib/kernel/module-host/delivery.ts.
 *
 * - At-least-once, in (ts, id) order across the module's subscribed types; the cursor moves after
 *   the handler returned. A throw or a handler over `ackTimeoutMs` is a failed attempt: the event
 *   comes again with doubling backoff, and after `giveUpMs` failing it is dropped (counted, logged).
 * - Each module is pumped on its own: one module's failing or slow handler never holds another's.
 * - Only while the module is active (its activation): a switched-off module's events wait at its
 *   cursor, and switched on again it gets the backlog (Decision 2026-12-14: no skip — the CRM's
 *   two-way sync must not miss a contact change made while it was off).
 * - A module's first cursor starts when its subscriptions were first registered in this process
 *   (its first load): nothing from before it subscribed is delivered.
 * - Handlers get the module's own principal (moduleServicePrincipal) as their registry call.
 *
 * The loader registers a loaded version's handlers with its context (setModuleSubscriptions) and
 * takes them away when it unmounts the version; the boot starts the one delivery of the process
 * (startOfficialEventDelivery) and kernel.module_subscriptions reads its status.
 */

/** A kernel event as the handler receives it (the SDK's ModuleDeliveredEvent; official-sdk.ts proves them equal). */
export type OfficialDeliveredEvent = {
  id: string
  ts: string
  type: string
  principalId: string | null
  source: string | null
  payload: unknown
}

export type OfficialEventHandler = (event: OfficialDeliveredEvent, ctx: unknown, call: RegistryCall) => void | Promise<void>

type Subscriber = {
  moduleId: string
  version: string
  handlers: Readonly<Record<string, OfficialEventHandler>>
  ctx: unknown
  /** When these subscriptions were registered: the start of a first cursor. */
  since: string
}

const subscribers = new Map<string, Subscriber>()

/**
 * A definition's `events`, checked: an object of functions keyed by kernel event types. Throws
 * (naming the module and the type) on anything else, so the loader refuses the version.
 */
export function checkSubscriptions(where: string, events: unknown): Record<string, OfficialEventHandler> {
  if (events === undefined) return {}
  if (typeof events !== 'object' || events === null || Array.isArray(events))
    throw new Error(`${where} has events that is not an object of handlers by event type`)
  const out: Record<string, OfficialEventHandler> = {}
  for (const [type, handler] of Object.entries(events)) {
    if (!isCoreEventType(type))
      throw new Error(
        `${where} subscribes to the event type "${type}", which is not in the kernel event catalog (src/lib/kernel/event-catalog.ts and the modules' published shell events)`,
      )
    if (typeof handler !== 'function') throw new Error(`${where} has an events["${type}"] that is not a function`)
    out[type] = handler as OfficialEventHandler
  }
  return out
}

/** Registers (or replaces) a loaded version's subscriptions; none clears them. */
export function setModuleSubscriptions(
  moduleId: string,
  version: string,
  handlers: Record<string, OfficialEventHandler>,
  ctx: unknown,
  now: () => number = Date.now,
): void {
  if (Object.keys(handlers).length === 0) {
    subscribers.delete(moduleId)
    return
  }
  subscribers.set(moduleId, { moduleId, version, handlers: { ...handlers }, ctx, since: new Date(now()).toISOString() })
}

export function clearModuleSubscriptions(moduleId: string): void {
  subscribers.delete(moduleId)
}

/** The modules with subscriptions right now and their types (diagnostics and specs). */
export function moduleSubscriptions(): { moduleId: string; version: string; types: string[] }[] {
  return [...subscribers.values()]
    .map((s) => ({ moduleId: s.moduleId, version: s.version, types: Object.keys(s.handlers).sort() }))
    .sort((a, b) => a.moduleId.localeCompare(b.moduleId))
}

export type OfficialDeliveryLimits = {
  /** How often every module's delivery is pumped. */
  pollMs: number
  /** At most this many events per module per pump. */
  batch: number
  retryBaseMs: number
  retryMaxMs: number
  giveUpMs: number
  /** A handler running longer than this counts as a failed attempt. */
  ackTimeoutMs: number
}

/** The company modules' values (host.ts DEFAULT_LIMITS): one behaviour for both kinds of module. */
export const OFFICIAL_DELIVERY_LIMITS: OfficialDeliveryLimits = {
  pollMs: 1_000,
  batch: 50,
  retryBaseMs: 1_000,
  retryMaxMs: 10 * 60_000,
  giveUpMs: 24 * 60 * 60_000,
  ackTimeoutMs: 30_000,
}

/** Events waiting are counted up to this; more shows as `waitingCapped`. */
export const WAITING_CAP = 1_000

export type ModuleSubscriptionStatus = {
  id: string
  version: string
  types: string[]
  /** Switched on: only an active module is delivered to. */
  active: boolean
  /** The last event delivered (or dropped); null = none since it subscribed. */
  lastDeliveredAt: string | null
  /** Events waiting for it, counted up to WAITING_CAP; `oldestWaitingAt` is how far behind it is. */
  waiting: number
  waitingCapped: boolean
  oldestWaitingAt: string | null
  /** Its head event fails: since when, how often, the next try, and why. */
  failing: { since: string; attempts: number; nextAttemptAt: string | null; error: string | null } | null
  /** Events dropped after failing for 24 h. */
  dropped: number
}

export type OfficialDeliveryDeps = {
  activations: Pick<ActivationStore, 'get'>
  cursors: EventCursorStore
  feed: EventFeed
  backlog: EventBacklog
  limits?: Partial<OfficialDeliveryLimits>
  now?: () => number
  /** Every failed attempt and every drop (the journal); default console.error. */
  logError?: (line: string, err?: unknown) => void
}

class HandlerTimeoutError extends Error {
  constructor(ms: number) {
    super(`the handler did not finish within ${ms} ms`)
    this.name = 'HandlerTimeoutError'
  }
}

export class OfficialEventDelivery {
  private readonly limits: OfficialDeliveryLimits
  private readonly now: () => number
  private readonly logError: (line: string, err?: unknown) => void
  private readonly busy = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private stopped = false

  constructor(private readonly deps: OfficialDeliveryDeps) {
    this.limits = { ...OFFICIAL_DELIVERY_LIMITS, ...deps.limits }
    this.now = deps.now ?? Date.now
    this.logError = deps.logError ?? ((line, err) => console.error(line, err))
  }

  start(): void {
    if (this.timer || this.stopped) return
    this.timer = setInterval(() => this.pumpAll(), this.limits.pollMs)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Starts a pump for every subscribed module that is not being pumped; each runs on its own. */
  pumpAll(): void {
    for (const id of subscribers.keys()) {
      if (this.busy.has(id)) continue
      void this.pump(id).catch((err: unknown) =>
        this.logError(`[modules] event delivery to official module ${id} failed`, err),
      )
    }
  }

  /** Delivers due events to one module, in order; at-least-once, the cursor moves after the handler returned. */
  async pump(moduleId: string): Promise<void> {
    if (this.busy.has(moduleId)) return
    this.busy.add(moduleId)
    try {
      const sub = subscribers.get(moduleId)
      if (!sub || this.stopped) return
      if (!(await this.deps.activations.get(moduleId))) return
      const types = Object.keys(sub.handlers)
      let cursor = await this.cursorOf(sub)
      for (let n = 0; n < this.limits.batch; n++) {
        if (this.stopped || subscribers.get(moduleId) !== sub) return
        if (cursor.nextAttemptAt && Date.parse(cursor.nextAttemptAt) > this.now()) return
        const [event] = await this.deps.feed.after(cursor, types, 1)
        if (!event) return
        const handler = sub.handlers[event.type]
        if (!handler) throw new Error(`the feed handed official module ${moduleId} an event of type ${event.type}, which it does not subscribe to`)
        const attempt = cursor.attempts + 1
        try {
          await this.withTimeout(
            Promise.resolve().then(() => handler(envelope(event), sub.ctx, eventCall(moduleId, event.id, attempt))),
          )
        } catch (err) {
          const next = retriedCursor(cursor, event, err, this.limits, this.now())
          this.logError(
            next.dropped
              ? `[modules] DROPPED event ${event.id} (${event.type}) for official module ${moduleId} ${sub.version} after ${attempt} attempts over ${this.limits.giveUpMs} ms: ${cursorErrorText(err)}`
              : `[modules] official module ${moduleId} ${sub.version}: its ${event.type} handler failed on event ${event.id} (attempt ${attempt}); next try at ${next.cursor.nextAttemptAt}`,
            err,
          )
          await this.deps.cursors.put(next.cursor)
          // A dropped event is behind it: the events after it go on; a retried one holds the rest.
          if (!next.dropped) return
          cursor = next.cursor
          continue
        }
        cursor = advancedCursor(cursor, event)
        await this.deps.cursors.put(cursor)
      }
    } finally {
      this.busy.delete(moduleId)
    }
  }

  /** Every subscribed module: its types, whether it is on, how far behind it is, what fails. */
  async status(): Promise<ModuleSubscriptionStatus[]> {
    const out: ModuleSubscriptionStatus[] = []
    for (const s of moduleSubscriptions()) {
      const sub = subscribers.get(s.moduleId)
      if (!sub) continue
      const cursor = (await this.deps.cursors.get(s.moduleId)) ?? newCursor(s.moduleId, sub.since)
      const backlog = await this.deps.backlog.waiting(cursor, s.types, WAITING_CAP)
      out.push({
        id: s.moduleId,
        version: s.version,
        types: s.types,
        active: await this.deps.activations.get(s.moduleId),
        lastDeliveredAt: cursor.lastTs,
        waiting: backlog.count,
        waitingCapped: backlog.count >= WAITING_CAP,
        oldestWaitingAt: backlog.oldestTs,
        failing: cursor.failingSince
          ? { since: cursor.failingSince, attempts: cursor.attempts, nextAttemptAt: cursor.nextAttemptAt, error: cursor.lastError }
          : null,
        dropped: cursor.dropped,
      })
    }
    return out
  }

  /** The module's cursor; a first one is written at once, starting when it subscribed. */
  private async cursorOf(sub: Subscriber): Promise<EventCursor> {
    const existing = await this.deps.cursors.get(sub.moduleId)
    if (existing) return existing
    const first = newCursor(sub.moduleId, sub.since)
    await this.deps.cursors.put(first)
    return first
  }

  private withTimeout(run: Promise<unknown>): Promise<unknown> {
    const ms = this.limits.ackTimeoutMs
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HandlerTimeoutError(ms)), ms)
    })
    return Promise.race([run, timeout]).finally(() => {
      if (timer) clearTimeout(timer)
    })
  }
}

function envelope(event: KernelEvent): OfficialDeliveredEvent {
  return {
    id: event.id,
    ts: event.ts,
    type: event.type,
    principalId: event.principalId ?? null,
    source: event.source ?? null,
    payload: JSON.parse(JSON.stringify(event.payload ?? null)) as unknown,
  }
}

/** The module's own principal; the request id names the event and the attempt (audit). */
export function eventCall(moduleId: string, eventId: string, attempt: number): RegistryCall {
  return { principal: moduleServicePrincipal(moduleId), requestId: `event:${eventId}:${attempt}` }
}

/**
 * The process's delivery lives on globalThis: a re-composed boot (dev: Vite evaluated the core
 * again) stops the previous one before it starts its own.
 */
const SLOT = Symbol.for('eigen.official-event-delivery')
const slot = globalThis as unknown as Record<symbol, OfficialEventDelivery | undefined>

export function startOfficialEventDelivery(deps: OfficialDeliveryDeps): OfficialEventDelivery {
  slot[SLOT]?.stop()
  const delivery = new OfficialEventDelivery(deps)
  slot[SLOT] = delivery
  delivery.start()
  return delivery
}

/** The process's delivery (kernel.module_subscriptions); loud when boot never started it. */
export function officialEventDelivery(): OfficialEventDelivery {
  const delivery = slot[SLOT]
  if (!delivery)
    throw new Error(
      'the official modules’ event delivery is not started in this process (boot did not run startOfficialEventDelivery)',
    )
  return delivery
}
