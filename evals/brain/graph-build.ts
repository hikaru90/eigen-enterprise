import type { GraphSearch } from './arms'
import type { EvalCompany } from './harness'
import type { CompanyFixture, MemberKey } from './types'
import { RECALL_K } from './arms'

/**
 * The graph arm's company graph (W2) for the eval company: what the modules share is reported to
 * the intake (brain.intake_backfill, as the owner — the seed's own writes already reported most of
 * it), then the compiler is drained on the real wiring (gateway + Clef, the run's provider). A
 * compile failure fails the arm loud with the item's error — never a partial graph silently.
 */

export const MAX_DRAIN_PASSES = 200

export async function buildEvalGraph(company: EvalCompany, f: CompanyFixture): Promise<void> {
  const owner = f.members.find((m) => m.role === 'owner')
  if (!owner) throw new Error('arm graph: the fixture has no owner to run brain.intake_backfill')
  await company.exec(owner.key, 'brain.intake_backfill', {})
  const [{ runGraphCompilerPass }, { liveCompilerDeps }, { brainIntakeDb }] = await Promise.all([
    import('$lib/server/brain/graph/compiler'),
    import('$lib/server/brain/graph/live'),
    import('$lib/server/brain/intake/port'),
  ])
  const live = liveCompilerDeps(await brainIntakeDb())
  let failure: string | null = null
  const deps = {
    ...live,
    mark: async (...a: Parameters<typeof live.mark>) => {
      if (!a[1].ok) failure = `${a[0].sourceModule}/${a[0].sourceKind}/${a[0].sourceId}: ${a[1].error}`
      return live.mark(...a)
    },
  }
  for (let pass = 0; pass < MAX_DRAIN_PASSES; pass++) {
    const r = await runGraphCompilerPass(deps, { limit: 50, maxCalls: Number.POSITIVE_INFINITY })
    if (failure) throw new Error(`arm graph: compiling the eval company failed — ${failure}`)
    if (r.compiled + r.removed + r.unchanged === 0) {
      console.log(`[eval:brain] graph built in ${pass} pass(es)`)
      return
    }
  }
  throw new Error(`arm graph: the intake's graph queue did not drain in ${MAX_DRAIN_PASSES} passes`)
}

/** brain.search as the member — the same registry call a chat turn of theirs makes. */
export function evalGraphSearch(company: EvalCompany): GraphSearch {
  return async (asker: MemberKey, question: string) => {
    const r = (await company.exec(asker, 'brain.search', { query: question, k: RECALL_K })) as { evidence: Array<{ rank: number; text: string }> }
    return r.evidence
  }
}
