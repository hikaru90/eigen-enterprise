import type { AppDatabase } from '$lib/server/db/context'
import { underItemCause } from './cause'
import { itemsAwaitingMetaLevel, recordMetaLevel } from './store'
import type { BrainMetaLevel, BrainQueueItem } from './types'

/**
 * The intake's background pass (plan/phase-brain-wiki.md W1), on the global job-queue tick
 * (src/lib/server/job-queue/tick.ts → ./tick.ts). Reports themselves are applied synchronously by
 * `reportToBrain`; what runs here is the slow part: `brain.meta_level` (Clef, shadow) once per
 * version of every live company item. The decision is logged in decision_log and recorded on the
 * item; nothing filters on it yet. The first failure ends the pass (logged); the item is retried on
 * a later tick, so a broken provider costs one call per tick, not one per item.
 */

export const META_LEVEL_BATCH = 20

/** One shadow decision for one item version: the logged choice (null = Clef gave none, shadow observes only). */
export type DecideMetaLevel = (item: BrainQueueItem) => Promise<BrainMetaLevel | null>

export type MetaLevelPassResult = { decided: number; failed: number }

export async function runMetaLevelPass(
  db: AppDatabase,
  decideMetaLevel: DecideMetaLevel,
  limit = META_LEVEL_BATCH,
): Promise<MetaLevelPassResult> {
  const items = await itemsAwaitingMetaLevel(db, limit)
  let decided = 0
  let failed = 0
  for (const item of items) {
    try {
      const level = await underItemCause(item, () => decideMetaLevel(item))
      if (level === null) {
        failed += 1
        console.error('[brain-intake] meta_level: Clef gave no answer', { item: itemLabel(item) })
        break
      }
      await recordMetaLevel(db, item.id, item.version, level)
      decided += 1
    } catch (err) {
      failed += 1
      console.error('[brain-intake] meta_level failed', {
        item: itemLabel(item),
        message: err instanceof Error ? err.message : String(err),
      })
      break
    }
  }
  return { decided, failed }
}

function itemLabel(item: BrainQueueItem): string {
  return `${item.sourceModule}/${item.sourceKind}/${item.sourceId}@${item.version}`
}
