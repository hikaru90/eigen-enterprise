import type { AppDatabase } from '$lib/server/db/context'
import type { BrainSourceState } from './store'
import type { BrainAudience, BrainItem, BrainItemReport } from './types'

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

export type DesiredSource = {
  sourceId: string
  /** When its content last changed (ms), e.g. updated_at or edited_at. */
  contentVersion: number
  audience: BrainAudience
  ownerUserId: string | null
}

export type ReconcilePlan = {
  upserts: Array<{ source: DesiredSource; version: number }>
  deletes: Array<{ sourceId: string; version: number }>
}

/** An audience in one canonical form (members sorted and unique), for comparing. */
export function canonicalAudience(a: BrainAudience): BrainAudience {
  return a.kind === 'members' ? { kind: 'members', userIds: [...new Set(a.userIds)].sort() } : { kind: a.kind }
}

const sameAudience = (a: BrainAudience, b: BrainAudience) =>
  JSON.stringify(canonicalAudience(a)) === JSON.stringify(canonicalAudience(b))

export function planReconcile(stored: ReadonlyMap<string, BrainSourceState>, desired: readonly DesiredSource[]): ReconcilePlan {
  const plan: ReconcilePlan = { upserts: [], deletes: [] }
  const wanted = new Set<string>()
  for (const source of desired) {
    wanted.add(source.sourceId)
    const held = stored.get(source.sourceId)
    if (!held) plan.upserts.push({ source, version: source.contentVersion })
    else if (held.deleted) plan.upserts.push({ source, version: Math.max(source.contentVersion, held.version + 1) })
    else if (source.contentVersion > held.version) plan.upserts.push({ source, version: source.contentVersion })
    else if (!sameAudience(held.audience, source.audience) || held.ownerUserId !== source.ownerUserId)
      plan.upserts.push({ source, version: held.version + 1 })
  }
  for (const [sourceId, held] of stored) {
    if (!held.deleted && !wanted.has(sourceId)) plan.deletes.push({ sourceId, version: held.version + 1 })
  }
  return plan
}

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
