/**
 * Background worker: drain pending enrich queue per user.
 */
import { traceStorage } from '$lib/server/activity/trace-context'
import { shouldScheduleDevCaptureEnrichWorker } from '$lib/server/auth/harness-account'
import { drainCaptureEnrichQueue } from '$lib/server/capture/enrich-queue-drain'
import { syncCaptureEnrichQueue } from '$lib/server/capture/sync-capture-enrich-queue'
import { withDbUser } from '$lib/server/db'

const activeWorkers = new Map<string, Promise<void>>()

export function isCaptureEnrichWorkerActive(userId: string): boolean {
  return activeWorkers.has(userId)
}

export function scheduleCaptureEnrichWorker(userId: string): void {
  if (activeWorkers.has(userId)) return

  // Started outside whatever trace is current (the capture that happened to start it): the drain
  // enriches every pending thought of the person, each under its own cause (enrich-queue-drain.ts).
  const work = traceStorage.exit(() => startWorker(userId))
  activeWorkers.set(userId, work)
}

function startWorker(userId: string): Promise<void> {
  return shouldScheduleDevCaptureEnrichWorker(userId)
    .then(async (allowed) => {
      if (!allowed) return
      return withDbUser(userId, async () => {
        await syncCaptureEnrichQueue(userId)
        await drainCaptureEnrichQueue(userId)
      })
    })
    .catch((err) => {
      console.error('[capture-enrich-worker] worker failed', {
        userId,
        message: err instanceof Error ? err.message : String(err),
      })
    })
    .finally(() => {
      activeWorkers.delete(userId)
    })
}

export async function awaitCaptureEnrichWorkerIdle(userId: string): Promise<void> {
  const pending = activeWorkers.get(userId)
  if (pending) await pending
}
