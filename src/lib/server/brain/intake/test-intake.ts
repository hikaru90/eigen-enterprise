import { canonicalAudience, planReconcile, type ReconcileDeps, type ReconcileResult } from './reconcile'
import type { BrainSourceState } from './store'
import type { BrainItem, BrainItemReport } from './types'

/**
 * An in-memory intake for reporter specs: `reconcile` plans like the live one (planReconcile) and
 * applies the reports to `items`, so a spec can run a reporter's reconcile twice and see the diff.
 */
export function memoryIntake() {
  const items = new Map<string, { version: number; deleted: boolean; item: BrainItem | null }>()
  const sent: BrainItemReport[] = []
  const reconcile = async (deps: ReconcileDeps): Promise<ReconcileResult> => {
    const prefix = `${deps.sourceModule}/${deps.sourceKind}/`
    const stored = new Map<string, BrainSourceState>()
    for (const [k, v] of items)
      if (k.startsWith(prefix))
        stored.set(k.slice(prefix.length), {
          version: v.version,
          deleted: v.deleted,
          audience: v.item ? canonicalAudience(v.item.audience) : { kind: 'owner' },
          ownerUserId: v.item?.ownerUserId ?? null,
        })
    const plan = planReconcile(stored, deps.desired)
    if (deps.prepare && plan.upserts.length > 0) await deps.prepare(plan.upserts.map((u) => u.source))
    const result: ReconcileResult = { upserts: 0, deletes: 0, unreadable: 0 }
    const del = (sourceId: string, version: number) => {
      sent.push({ op: 'delete', key: { sourceModule: deps.sourceModule, sourceKind: deps.sourceKind, sourceId }, version })
      items.set(prefix + sourceId, { version, deleted: true, item: null })
      result.deletes++
    }
    for (const { source, version } of plan.upserts) {
      const item = await deps.build(source, version)
      if (item) {
        sent.push({ op: 'upsert', item })
        items.set(prefix + source.sourceId, { version, deleted: false, item })
        result.upserts++
      } else {
        result.unreadable++
        const held = stored.get(source.sourceId)
        if (held && !held.deleted) del(source.sourceId, held.version + 1)
      }
    }
    for (const d of plan.deletes) del(d.sourceId, d.version)
    return result
  }
  return { items, sent, reconcile }
}
