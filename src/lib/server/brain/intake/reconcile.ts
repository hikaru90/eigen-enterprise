import type { AppDatabase } from '$lib/server/db/context'
import type { BrainItem, BrainItemReport } from './types'

/**
 * Reconciling one module kind into the intake (plan/phase-brain-wiki.md W1), for sources whose
 * changes are too scattered to report at each write site — Drive files (content, names, moves and
 * grants on the file or any folder above it) and Messages (posts, edits, channel grants, DM members).
 *
 * The module lists what it shares now (`DesiredSource`: id, content version, audience, owner);
 * `planReconcile` diffs that against what the intake holds (`sourceStates`) and says what to report:
 * - new, or revived after a tombstone → upsert;
 * - content changed (its content version passed the stored version) → upsert at the content version;
 * - only the audience or owner changed (a share, an unshare, a member added) → upsert at stored + 1;
 * - gone (deleted, trashed, no longer readable) → delete at stored + 1.
 * Versions therefore stay monotonic even though an audience change has no timestamp of its own.
 */

// The planner is pure and lives in the official-module SDK (one source for the core and modules' specs).
import { canonicalAudience, planReconcile, type DesiredSource, type ReconcilePlan } from '../../../../../contracts/sdk/official/brain-intake'
export { canonicalAudience, planReconcile, type DesiredSource, type ReconcilePlan }

export type ReconcileDeps = {
  sourceModule: string
  sourceKind: string
  desired: readonly DesiredSource[]
  /** The full item for a planned upsert at `version`; null = it cannot be read after all (then it is not, or no longer, reported). */
  build: (source: DesiredSource, version: number) => Promise<BrainItem | null>
  /** Called once with every planned upsert before any build (load their content in a few reads). */
  prepare?: (sources: DesiredSource[]) => Promise<void>
  /** Defaults to the live intake (admin pool). */
  db?: AppDatabase
  /** Reports per reportToBrain call. */
  batch?: number
}

export type ReconcileResult = { upserts: number; deletes: number; unreadable: number }

/** Plans and sends one kind's reports; returns how many of each it sent. */
export async function reconcileSources(deps: ReconcileDeps): Promise<ReconcileResult> {
  const [{ brainIntakeDb, reportToBrain }, { sourceStates }] = await Promise.all([import('./port'), import('./store')])
  const db = deps.db ?? (await brainIntakeDb())
  const stored = await sourceStates(db, deps.sourceModule, deps.sourceKind)
  const plan = planReconcile(stored, deps.desired)
  const key = (sourceId: string) => ({ sourceModule: deps.sourceModule, sourceKind: deps.sourceKind, sourceId })
  const result: ReconcileResult = { upserts: 0, deletes: 0, unreadable: 0 }
  const batch = deps.batch ?? 50
  if (deps.prepare && plan.upserts.length > 0) await deps.prepare(plan.upserts.map((u) => u.source))
  let pending: BrainItemReport[] = []
  const flush = async () => {
    if (pending.length > 0) await reportToBrain(pending, db)
    pending = []
  }
  for (const { source, version } of plan.upserts) {
    const item = await deps.build(source, version)
    if (item) {
      pending.push({ op: 'upsert', item })
      result.upserts++
    } else {
      result.unreadable++
      const held = stored.get(source.sourceId)
      if (held && !held.deleted) {
        pending.push({ op: 'delete', key: key(source.sourceId), version: held.version + 1 })
        result.deletes++
      }
    }
    if (pending.length >= batch) await flush()
  }
  for (const d of plan.deletes) {
    pending.push({ op: 'delete', key: key(d.sourceId), version: d.version })
    result.deletes++
    if (pending.length >= batch) await flush()
  }
  await flush()
  return result
}
