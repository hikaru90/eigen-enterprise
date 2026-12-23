import { traceStorage } from '$lib/server/activity/trace-context'
import { pluginOn } from '$lib/server/plugins/background'
import { moduleTick, moduleTickIds } from './module-ticks'

/**
 * The ticks of every module the global tick has no line of its own for. A module's `provideTick` promises
 * a run every minute; the global tick used to name each module, so one nobody added was never run and
 * nothing said so (2026-12-23: Support, CRM and Business ledger; Support's chats had no knowledge and a
 * failed answer was never tried again).
 *
 * While its module is switched on, each runs on a lane of its own: the global tick only starts it and goes
 * on (a knowledge refresh takes minutes of model calls). One run per module at a time; a failing one is
 * logged with its module and the next minute starts it again.
 */

/** Modules tick.ts runs itself, each with its own rule (Calendar's reminders first, Drive always on, …). */
const RUN_BY_GLOBAL_TICK: ReadonlySet<string> = new Set(['calendar', 'drive', 'contribute', 'coworkers', 'messages'])

const running = new Map<string, Promise<void>>()

export async function startOtherModuleTicks(): Promise<void> {
  for (const id of moduleTickIds()) {
    if (RUN_BY_GLOBAL_TICK.has(id) || running.has(id)) continue
    if (!(await pluginOn(id, 'its background work'))) continue
    const tick = moduleTick(id)
    if (!tick) continue
    // Outside whatever trace is current, like the brain's lane: no reply caused this work.
    const pass = traceStorage
      .exit(async () => void (await tick()))
      .catch((err: unknown) => {
        console.error(`[${id}] background tick failed`, { message: err instanceof Error ? err.message : String(err) })
      })
      .finally(() => {
        running.delete(id)
      })
    running.set(id, pass)
  }
}

/** The running passes (tests wait on them). */
export function runningModuleTicks(): Promise<void>[] {
  return [...running.values()]
}
