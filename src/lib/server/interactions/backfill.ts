import type { InteractionBackfillRun, InteractionsBackfill } from './types'

/**
 * interactions.backfill (plan/phase-crm.md §3.1): every source module reports what it already holds,
 * once, through the same reporter as its live path (idempotent: a row already stored is updated, not
 * duplicated). Email is core and runs first; an official module (Calendar, Calls) provides its own
 * from `start()` through ctx.interactions and takes it back in `stop()`, like brain backfills.
 *
 * A run is a row (interaction_backfill_run) and one job of the queue (interactions_backfill), so it
 * outlives the click and interactions.backfill_status shows how it went.
 */

const provided = new Map<string, InteractionsBackfill>()

/** Provides module `moduleId`'s backfill; returns the undo for the module's `stop()`. */
export function provideInteractionsBackfill(moduleId: string, backfill: InteractionsBackfill): () => void {
  if (provided.has(moduleId)) throw new Error(`module ${moduleId} already provides an interactions backfill`)
  provided.set(moduleId, backfill)
  return () => {
    if (provided.get(moduleId) === backfill) provided.delete(moduleId)
  }
}

/** Every provided backfill, by module id. */
export function providedInteractionsBackfills(): Array<[string, InteractionsBackfill]> {
  return [...provided.entries()]
}

/** A running run older than this is a run whose process is gone (a restart): it is marked failed. */
export const STALE_RUN_MS = 2 * 60 * 60 * 1000

export type BackfillRunStore = {
  get(id: string): Promise<InteractionBackfillRun | null>
  /** pending → running; false when it is not pending. */
  start(id: string): Promise<boolean>
  finish(
    id: string,
    outcome: { status: 'done'; counts: Record<string, Record<string, number>> } | { status: 'failed'; counts: Record<string, Record<string, number>>; error: string },
  ): Promise<void>
}

/**
 * Runs one queued run: each backfill in turn, its counts recorded per module. The first failure
 * ends the run as failed (with what was counted so far and why) and is thrown on, so the job is
 * marked failed too; repeating the run is safe.
 */
export async function runInteractionsBackfill(
  deps: { runs: BackfillRunStore; backfills: () => Promise<Array<[string, InteractionsBackfill]>> },
  runId: string,
): Promise<InteractionBackfillRun['counts']> {
  const run = await deps.runs.get(runId)
  if (!run) throw new Error(`interactions backfill run ${runId} does not exist`)
  if (!(await deps.runs.start(runId))) return run.counts
  const counts: InteractionBackfillRun['counts'] = {}
  for (const [moduleId, backfill] of await deps.backfills()) {
    try {
      counts[moduleId] = await backfill({ memberUserId: run.memberUserId })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await deps.runs.finish(runId, { status: 'failed', counts, error: `${moduleId}: ${message}` })
      throw err
    }
  }
  await deps.runs.finish(runId, { status: 'done', counts })
  return counts
}
