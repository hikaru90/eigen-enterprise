import { and, desc, eq, gte } from 'drizzle-orm'
import { building } from '$app/environment'
import { moduleSource } from '$lib/kernel/cloudevents'
import { emitKernelEvent } from '$lib/kernel/events'
import { companyDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { kernelEvents } from '$lib/server/db/kernel.schema'
import { EeClient, SubstrateUnavailableError } from '$lib/server/ee/client'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import {
  serverAlertItems,
  tickWatchdogNotice,
  WATCHDOG_EVENT_TYPES,
  WATCHDOG_NOTICE_TYPE,
  type WatchdogEventType,
  type WatchdogNoticeDeps,
  type WatchdogRestart,
} from './watchdog-notice'

const isWatchdogType = (t: string): t is WatchdogEventType => (WATCHDOG_EVENT_TYPES as readonly string[]).includes(t)

/** ee's watchdog restarts of every workload, from its journal; null when not running under ee. */
export async function eeWatchdogRestarts(client: EeClient): Promise<WatchdogRestart[] | null> {
  let names: string[]
  try {
    names = (await client.status()).workloads.map((w) => w.name)
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return null
    throw err
  }
  const out: WatchdogRestart[] = []
  for (const name of names) {
    for (const e of (await client.events(name)).events) {
      if (isWatchdogType(e.type)) out.push({ id: e.id, time: e.time, type: e.type, workload: e.workload ?? name, message: e.message })
    }
  }
  return out
}

/** Production wiring (ee over its socket, kernel_events, web push), the same shape as the backup health tick. */
export function liveWatchdogNoticeDeps(client = new EeClient()): WatchdogNoticeDeps {
  return {
    restarts: () => eeWatchdogRestarts(client),
    // kernel_events is company-level; this tick runs outside any request (companyDb, not getDb).
    hasEvent: async (id) => (await companyDb().select({ id: kernelEvents.id }).from(kernelEvents).where(eq(kernelEvents.id, id)).limit(1)).length > 0,
    emit: async (e) => {
      const { appKernel } = await import('$lib/server/boot')
      const kernel = await appKernel()
      await emitKernelEvent(kernel.eventSink, { id: e.id, type: e.type, source: moduleSource('website'), payload: e.payload })
    },
    ownerId: async () => {
      const [row] = await authDb.select({ id: user.id }).from(user).where(eq(user.role, 'owner')).limit(1)
      return row?.id ?? null
    },
    push: async (userId, p) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      const r = await pushToPerson(userId, p)
      if (!r) throw new Error('no device with notifications on')
      if (r.sent === 0) throw new Error(`push not delivered: ${r.errors.join('; ') || 'no live subscription'}`)
    },
  }
}

const BELL_WINDOW_MS = 7 * 24 * 60 * 60_000

/** The bell's server items: the owner's only, the restarts recorded in the last week. */
export async function serverAlertInboxSource(userId: string): Promise<InboxSourceItem[]> {
  const { getUserRole } = await import('$lib/server/auth/user-role')
  if ((await getUserRole(userId)) !== 'owner') return []
  const rows = await companyDb()
    .select({ id: kernelEvents.id, payload: kernelEvents.payload })
    .from(kernelEvents)
    .where(and(eq(kernelEvents.type, WATCHDOG_NOTICE_TYPE), gte(kernelEvents.ts, new Date(Date.now() - BELL_WINDOW_MS))))
    .orderBy(desc(kernelEvents.ts))
    .limit(20)
  return serverAlertItems(rows.map((r) => ({ id: r.id, payload: r.payload as Record<string, unknown> })))
}

/** ee's journal is local (a socket read): once a minute is cheap and the watchdog restarts at most every few minutes. */
export const WATCHDOG_NOTICE_TICK_MS = 60_000

let started = false

export function startWatchdogNoticeTicker(): void {
  if (started || building) return
  started = true
  const deps = liveWatchdogNoticeDeps()
  const run = () => {
    void tickWatchdogNotice(deps)
      .then((r) => {
        if (r.managed && r.recorded.length) console.info('[watchdog-notice] recorded', { restarts: r.recorded, pushErrors: r.pushErrors })
      })
      .catch((err) => {
        console.error('[watchdog-notice] tick failed', { message: err instanceof Error ? err.message : String(err) })
      })
  }
  run()
  const timer = setInterval(run, WATCHDOG_NOTICE_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
}
