import type { UserJobQueue } from '$lib/server/db/schema'
import { KernelError } from '$lib/kernel/errors'
import { interactionLedger, dbLedgerStore, type InteractionLedger, type InteractionsRecorded } from './ledger'
import { providedInteractionsBackfills, runInteractionsBackfill, STALE_RUN_MS } from './backfill'
import type { InteractionBackfillRun, InteractionsBackfill } from './types'

/**
 * The live ledger: the DB store over companyDb() (the request's handle inside a request, the pool
 * outside one: ingest and the job queue report from the background), `interactions.recorded`
 * through the kernel's DbEventSink (not appKernel(): a report must not compose the whole app), and
 * the backfill job.
 */

export const INTERACTIONS_BACKFILL_JOB = 'interactions_backfill' as const

async function db() {
  return (await import('$lib/server/db')).companyDb()
}

let sink: import('$lib/kernel/events').EventSink | undefined

async function emitRecorded(event: InteractionsRecorded): Promise<void> {
  const [{ DbEventSink }, { emitKernelEvent }, { moduleSource }] = await Promise.all([
    import('$lib/kernel/db-stores'),
    import('$lib/kernel/events'),
    import('$lib/kernel/cloudevents'),
  ])
  sink ??= new DbEventSink(db)
  await emitKernelEvent(sink, { type: 'interactions.recorded', source: moduleSource('members'), payload: event })
}

let ledger: InteractionLedger | undefined

/** The process's ledger. */
export function liveInteractions(): InteractionLedger {
  ledger ??= interactionLedger({ store: dbLedgerStore(db), recorded: emitRecorded })
  return ledger
}

/** Email's reporter (core) first, then every backfill an official module provides. */
async function liveBackfills(): Promise<Array<[string, InteractionsBackfill]>> {
  const { emailInteractionsBackfill } = await import('../../core-modules/email/inbox/interactions-live')
  return [['email', emailInteractionsBackfill], ...providedInteractionsBackfills()]
}

/**
 * Queues a backfill run as `requestedBy` (the job runs as them). `memberUserId` set: only that
 * member's own sources (they included themselves again). A company-wide run already queued or
 * running refuses (run_in_progress); a member's own run already queued is returned as it is.
 */
export async function requestInteractionsBackfill(requestedBy: string, memberUserId: string | null): Promise<InteractionBackfillRun> {
  const [store, { enqueueUserJob }] = await Promise.all([import('./store'), import('$lib/server/job-queue/enqueue')])
  const handle = await db()
  const since = new Date(Date.now() - STALE_RUN_MS)
  await store.failStaleBackfillRuns(handle, since)
  const [active] = await store.activeBackfillRuns(handle, memberUserId, since)
  if (active) {
    if (memberUserId !== null) return active
    throw new KernelError('run_in_progress', `An interactions backfill is already ${active.status === 'pending' ? 'queued' : 'running'} (${active.id}).`)
  }
  const run = await store.insertBackfillRun(handle, requestedBy, memberUserId)
  const queued = await enqueueUserJob({
    userId: requestedBy,
    jobType: INTERACTIONS_BACKFILL_JOB,
    runAfter: new Date(),
    dedupeKey: `${INTERACTIONS_BACKFILL_JOB}:${run.id}`,
    payload: { runId: run.id },
    maxAttempts: 1,
  })
  if (!queued.enqueued) throw new Error(`interactions backfill ${run.id}: the job was not queued (${queued.reason})`)
  return run
}

/** The newest runs, newest first (counts only). */
export async function interactionsBackfillRuns(limit: number): Promise<InteractionBackfillRun[]> {
  const store = await import('./store')
  return store.latestBackfillRuns(await db(), limit)
}

/** The job queue's handler for interactions_backfill. */
export async function processInteractionsBackfillJob(job: Pick<UserJobQueue, 'id' | 'payload'>): Promise<void> {
  const runId = typeof job.payload.runId === 'string' ? job.payload.runId : ''
  if (!runId) throw new Error(`interactions backfill job ${job.id} has no runId`)
  const store = await import('./store')
  await runInteractionsBackfill(
    {
      runs: {
        get: async (id) => store.getBackfillRun(await db(), id),
        start: async (id) => store.startBackfillRun(await db(), id),
        finish: async (id, outcome) => store.finishBackfillRun(await db(), id, outcome),
      },
      backfills: liveBackfills,
    },
    runId,
  )
}
