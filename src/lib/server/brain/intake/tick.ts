import type { BrainMetaLevel, BrainQueueItem } from './types'

/**
 * The brain intake on the global job-queue tick (src/lib/server/job-queue/tick.ts; plan/phase-brain-wiki.md W1):
 * 1. Memory's projects are reconciled into the intake (src/lib/core-modules/memory/brain-report.ts: ~30 write
 *    sites, so a diff by updated_at instead of a report at each);
 * 0. rows stored before the intake sealed at rest are sealed (./seal.ts; a no-op once done);
 * 2. `brain.meta_level` (shadow) runs for company items whose current version has no decision yet;
 * 3. the graph compiler drains the `graph` queue (src/lib/server/brain/graph/tick.ts, W2).
 * Each step's failure is logged loudly and never stops the rest of the tick.
 */
export async function tickBrainIntake(): Promise<void> {
  try {
    const [{ sealPlainBrainItems }, { brainIntakeDb }] = await Promise.all([import('./store'), import('./port')])
    const sealed = await sealPlainBrainItems(await brainIntakeDb())
    if (sealed > 0) console.info('[brain-intake] sealed plain items at rest', { sealed })
  } catch (err) {
    console.error('[brain-intake] sealing plain items failed', { message: err instanceof Error ? err.message : String(err) })
  }
  try {
    const { reconcileMemoryProjects } = await import('../../../core-modules/memory/brain-report')
    await reconcileMemoryProjects()
  } catch (err) {
    console.error('[brain-intake] project reconcile failed', { message: err instanceof Error ? err.message : String(err) })
  }
  try {
    const [{ runMetaLevelPass }, { brainIntakeDb }] = await Promise.all([import('./worker'), import('./port')])
    await runMetaLevelPass(await brainIntakeDb(), liveDecideMetaLevel)
  } catch (err) {
    console.error('[brain-intake] meta_level pass failed', { message: err instanceof Error ? err.message : String(err) })
  }
  try {
    const { tickBrainGraph } = await import('../graph/tick')
    await tickBrainGraph()
  } catch (err) {
    console.error('[brain-graph] compiler pass failed', { message: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * One shadow decision on the company's provider, billed to the item's owner (the company owner for
 * a company-owned item), logged in decision_log. Shadow with no current judge: Clef's choice is
 * observed and recorded, nothing acts on it.
 */
export async function liveDecideMetaLevel(item: BrainQueueItem): Promise<BrainMetaLevel | null> {
  const [{ decide }, { brainMetaLevel }, { companyOwnerId, onCompanyProvider }, { withDbUser }] = await Promise.all([
    import('$lib/server/decisions/decide'),
    import('../../../core-modules/memory/brain-report'),
    import('$lib/server/llm/company-provider'),
    import('$lib/server/db'),
  ])
  const payer = item.ownerUserId ?? (await companyOwnerId())
  if (!payer) throw new Error('The company has no owner yet, so brain.meta_level cannot run for a company-owned item.')
  const r = await withDbUser(payer, () =>
    onCompanyProvider(() =>
      decide(brainMetaLevel, item, { requestedBy: payer, subjectUserId: item.ownerUserId, judge: { none: true } }),
    ),
  )
  if (r.outcome === 'decided') return r.choice
  if (r.outcome === 'observed') return r.clef?.choice ?? null
  return null
}
