/**
 * Backfills other modules provide for `brain.intake_backfill` (plan/phase-brain-wiki.md W1), like
 * module-ticks.ts: an official module (loaded from its bundle) provides its backfill from `start()`
 * and takes it back in `stop()`, so the tool (Memory's) never imports another module. A backfill
 * reports everything its module shares once, idempotently, and returns how many reports it sent per kind.
 */
export type BrainBackfill = () => Promise<Record<string, number>>

const backfills = new Map<string, BrainBackfill>()

/** Provides module `moduleId`'s backfill; returns the undo for the module's `stop()`. */
export function provideBrainBackfill(moduleId: string, backfill: BrainBackfill): () => void {
  if (backfills.has(moduleId)) throw new Error(`module ${moduleId} already provides a brain backfill`)
  backfills.set(moduleId, backfill)
  return () => {
    if (backfills.get(moduleId) === backfill) backfills.delete(moduleId)
  }
}

/** Every provided backfill, by module id. */
export function brainBackfills(): Array<[string, BrainBackfill]> {
  return [...backfills.entries()]
}
