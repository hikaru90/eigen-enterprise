import type { CoreEventType } from '$lib/kernel/event-catalog'
import { stableEventId } from '$lib/server/backups/health'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/**
 * The owner hears when ee's watchdog restarts a hung slot (plan/incident-2026-12-03, step 10).
 * ee journals `workload.watchdog_restarted` (and `workload.watchdog_restart_failed`); the app
 * looks at ee's journal on a tick, records each restart once in kernel_events (a stable id from
 * ee's event id) and pushes the owner once. The bell lists the recorded restarts of the last week
 * for the owner (kind `server`). Restarts older than a day are left alone, so the first tick after
 * an update never floods the owner with old ones.
 */

export const WATCHDOG_EVENT_TYPES = ['workload.watchdog_restarted', 'workload.watchdog_restart_failed'] as const
export type WatchdogEventType = (typeof WATCHDOG_EVENT_TYPES)[number]
export type WatchdogRestart = { id: string; time: string; type: WatchdogEventType; workload: string; message: string }

export const WATCHDOG_NOTICE_TYPE = 'substrate.watchdog_restarted' satisfies CoreEventType
/** Where the owner looks: the server's settings (substrate status). */
export const SERVER_HREF = '/m/website/settings'
const FRESH_MS = 24 * 60 * 60_000

export type WatchdogNoticeDeps = {
  /** ee's watchdog restarts (every workload), or null when not running under ee. */
  restarts(): Promise<WatchdogRestart[] | null>
  hasEvent(id: string): Promise<boolean>
  emit(e: { id: string; type: CoreEventType; payload: Record<string, unknown> }): Promise<void>
  ownerId(): Promise<string | null>
  push(userId: string, p: { title: string; body: string; url: string; tag: string }): Promise<void>
  now?: () => Date
}

export type WatchdogNoticeTick = { managed: false } | { managed: true; recorded: string[]; pushErrors: string[] }

function titleOf(workload: string, kind: string): string {
  const failed = kind === 'workload.watchdog_restart_failed'
  if (workload === 'os') return failed ? 'eigenEnterprise hung and could not be restarted' : 'eigenEnterprise was restarted'
  return failed ? `The app “${workload}” hung and could not be restarted` : `The app “${workload}” was restarted`
}

const detailOf = (kind: string, message: string): string =>
  kind === 'workload.watchdog_restart_failed' ? `It stopped answering. ${message}` : `It stopped answering; ee restarted it. ${message}`

export async function tickWatchdogNotice(d: WatchdogNoticeDeps): Promise<WatchdogNoticeTick> {
  const restarts = await d.restarts()
  if (!restarts) return { managed: false }
  const now = (d.now ?? (() => new Date()))().getTime()
  const recorded: string[] = []
  const pushErrors: string[] = []
  const fresh = restarts.filter((r) => now - Date.parse(r.time) <= FRESH_MS).sort((a, b) => a.time.localeCompare(b.time))
  for (const r of fresh) {
    const id = stableEventId(`substrate.watchdog:${r.id}`)
    if (await d.hasEvent(id)) continue
    const owner = await d.ownerId()
    let pushError: string | null = null
    if (owner) {
      try {
        await d.push(owner, { title: titleOf(r.workload, r.type), body: detailOf(r.type, r.message).slice(0, 140), url: SERVER_HREF, tag: 'server-watchdog' })
      } catch (err) {
        // No device is a legit state (the bell still has it); recorded, not retried.
        pushError = err instanceof Error ? err.message : String(err)
        pushErrors.push(pushError)
      }
    } else pushError = 'the company has no owner yet'
    await d.emit({
      id,
      type: WATCHDOG_NOTICE_TYPE,
      payload: { eeEventId: r.id, kind: r.type, workload: r.workload, at: r.time, message: r.message, ownerId: owner, pushError },
    })
    recorded.push(r.id)
  }
  return { managed: true, recorded, pushErrors }
}

/** The bell's items for the owner from the recorded restarts (kernel_events rows). */
export function serverAlertItems(rows: Array<{ id: string; payload: Record<string, unknown> }>): InboxSourceItem[] {
  return rows.map((row) => {
    const p = row.payload as { workload: string; at: string; message: string; kind: string }
    return { key: `server:${row.id}`, kind: 'server' as const, title: titleOf(p.workload, p.kind), detail: detailOf(p.kind, p.message), href: SERVER_HREF, at: p.at }
  })
}
