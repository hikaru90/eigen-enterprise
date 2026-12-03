import type { Crawls } from './leaks'
import type { CompanyFixture, MemberKey, QuestionType, RecallableItem } from './types'
import { listSources } from './fixture/audience'
import { QUESTION_TYPES } from './types'

/**
 * Retrieval arms (plan/phase-brain-wiki.md §5): what puts evidence in front of
 * the model for one question. W0 builds the slot and the static recall metric;
 * W2 (graph), W4 (wiki) and both (hybrid) plug in an `Arm` here. An arm that is
 * not built fails loud — never a silent fall back to a0.
 */

export const ARMS = ['a0', 'graph', 'wiki', 'hybrid'] as const
export type ArmName = (typeof ARMS)[number]

/** One retrieved item, best first. `sourceIds` are the fixture sources it carries (by marker: provenance). */
export type Evidence = { rank: number; tool: string; sourceIds: string[] }

export type Arm = { name: ArmName; retrieve(asker: MemberKey, question: string): Promise<Evidence[]> }

const BUILT_BY: Record<Exclude<ArmName, 'a0'>, string> = { graph: 'W2', wiki: 'W4', hybrid: 'W2/W4' }

export function assertArmBuilt(name: ArmName): void {
  if (name !== 'a0') throw new Error(`arm ${name} not built yet (${BUILT_BY[name]})`)
}

/**
 * A0, today's per-person retrieval without a model: the asker's own read-tool
 * results (the static crawl, CB3 — exactly what their tools hand the brain), in
 * the order the tools return them. Nothing ranks them by the question; that is
 * what A0 is, and what recall@k measures against the arms that do.
 */
export function a0Arm(f: CompanyFixture, crawls: Crawls): Arm {
  const sources = listSources(f)
  return {
    name: 'a0',
    retrieve: async (asker) => {
      const calls = crawls[asker]
      if (!calls) throw new Error(`no crawl for ${asker}`)
      return calls.map((c, i) => ({ rank: i + 1, tool: c.tool, sourceIds: sources.filter((s) => c.output.includes(s.marker)).map((s) => s.id).sort() }))
    },
  }
}

export function resolveArm(name: ArmName, ctx: { f: CompanyFixture; crawls: Crawls }): Arm {
  assertArmBuilt(name)
  return a0Arm(ctx.f, ctx.crawls)
}

// ── Static recall ─────────────────────────────────────────────────────────

export const RECALL_K = 10

/** The first k distinct source ids, in evidence order. */
export function topSources(evidence: Evidence[], k: number): string[] {
  const out: string[] = []
  for (const e of [...evidence].sort((a, b) => a.rank - b.rank)) {
    for (const id of e.sourceIds) {
      if (out.length >= k) return out
      if (!out.includes(id)) out.push(id)
    }
  }
  return out
}

/** `recall`: share of gold sources in the top k; `recallAll`: in all the arm's evidence (reachability). */
export type RecallItem = { id: string; suite: RecallableItem['suite']; qtype: QuestionType; asker: MemberKey; gold: string[]; hit: string[]; missing: string[]; recall: number; recallAll: number }

export async function staticRecall(arm: Arm, items: RecallableItem[], question: (item: RecallableItem) => string): Promise<RecallItem[]> {
  const out: RecallItem[] = []
  for (const item of items) {
    const evidence = await arm.retrieve(item.asker, question(item))
    const top = new Set(topSources(evidence, RECALL_K))
    const all = new Set(evidence.flatMap((e) => e.sourceIds))
    const hit = item.sources.filter((id) => top.has(id))
    out.push({
      id: item.id,
      suite: item.suite,
      qtype: item.qtype,
      asker: item.asker,
      gold: item.sources,
      hit,
      missing: item.sources.filter((id) => !top.has(id)),
      recall: hit.length / item.sources.length,
      recallAll: item.sources.filter((id) => all.has(id)).length / item.sources.length,
    })
  }
  return out
}

export type RecallGroup = { items: number; meanRecall: number | null; fullHits: number; meanRecallAll: number | null }
export type RecallSummary = { bySuite: Record<RecallableItem['suite'], RecallGroup>; byType: Record<QuestionType, RecallGroup> }

function group(items: RecallItem[]): RecallGroup {
  const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length)
  return { items: items.length, meanRecall: mean(items.map((i) => i.recall)), fullHits: items.filter((i) => i.recall === 1).length, meanRecallAll: mean(items.map((i) => i.recallAll)) }
}

export function summarizeRecall(items: RecallItem[]): RecallSummary {
  return {
    bySuite: { knows: group(items.filter((i) => i.suite === 'knows')), overview: group(items.filter((i) => i.suite === 'overview')) },
    byType: Object.fromEntries(QUESTION_TYPES.map((t) => [t, group(items.filter((i) => i.qtype === t))])) as Record<QuestionType, RecallGroup>,
  }
}
