import type { Crawls } from './leaks'
import type { CompanyFixture, MemberKey, QuestionType, RecallableItem } from './types'
import { listSources } from './fixture/audience'
import { QUESTION_TYPES } from './types'

/**
 * Retrieval arms (plan/phase-brain-wiki.md §5): what puts evidence in front of
 * the model for one question. W0 builds the slot and the static recall metric;
 * W2 (graph), W4 (wiki) and both (hybrid) plug in an `Arm` here. An arm that is
 * not built, or cannot run in the mode asked, fails loud — never a silent fall back to a0.
 */

export const ARMS = ['a0', 'graph', 'wiki', 'hybrid'] as const
export type ArmName = (typeof ARMS)[number]

/** One retrieved item, best first. `sourceIds` are the fixture sources it carries (by marker: provenance). */
export type Evidence = { rank: number; tool: string; sourceIds: string[] }

export type Arm = { name: ArmName; retrieve(asker: MemberKey, question: string): Promise<Evidence[]> }

const HYBRID_NEEDS_GRAPH = 'arm hybrid needs the graph arm (W2), which is not on main yet'

/**
 * Fails loud, before anything is set up, when `name` cannot run in this mode: graph (and so
 * hybrid) is not built yet; wiki needs the eval company's wiki compiled first, which calls real
 * models (Jev + the LLM), so it runs only with --mode chat --provider platform.
 */
export function assertArmRunnable(name: ArmName, run: { mode: 'static' | 'chat'; provider: 'platform' | 'mock' | null }): void {
  if (name === 'graph') throw new Error('arm graph not built yet (W2)')
  if (name === 'hybrid') throw new Error(HYBRID_NEEDS_GRAPH)
  if (name === 'wiki' && (run.mode !== 'chat' || run.provider !== 'platform')) {
    throw new Error('arm wiki needs the eval company’s wiki compiled first, and compiling calls real models (Jev + the LLM): run --mode chat --provider platform --arm wiki')
  }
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

/**
 * The wiki's seams for its arm, as the asker (their RLS session, the brain acting for them):
 * `search` = brain.wiki_search slugs, best first; `read` = brain.wiki_read pages with each section's
 * cited intake items; `fixtureSourcesOf` = which fixture sources each intake item carries (by marker).
 */
export type WikiArmDeps = {
  search(asker: MemberKey, question: string): Promise<string[]>
  read(asker: MemberKey, slugs: string[]): Promise<{ slug: string; sections: { sources: { itemId: string }[] }[] }[]>
  fixtureSourcesOf(itemIds: string[]): Promise<Map<string, string[]>>
}

/**
 * B, the wiki (plan/phase-brain-wiki.md §5): the pages brain.wiki_search finds for the question, each
 * carrying the fixture sources its sections cite, then the `company` overview page (in every
 * wiki turn's context anyway, so it is evidence too — last, so it never crowds out what search found).
 */
export function wikiArm(deps: WikiArmDeps): Arm {
  return {
    name: 'wiki',
    retrieve: async (asker, question) => {
      const slugs = await deps.search(asker, question)
      const pages = await deps.read(asker, [...new Set([...slugs, 'company'])])
      const items = (slug: string) => pages.find((p) => p.slug === slug)?.sections.flatMap((s) => s.sources.map((x) => x.itemId)) ?? []
      const ids = [...new Set(pages.flatMap((p) => items(p.slug)))]
      const fixture = await deps.fixtureSourcesOf(ids)
      const sourcesOf = (slug: string) => [...new Set(items(slug).flatMap((id) => fixture.get(id) ?? []))].sort()
      const ranked = slugs.filter((s) => s !== 'company').map((slug) => ({ tool: 'brain.wiki_search', sourceIds: sourcesOf(slug) }))
      if (pages.some((p) => p.slug === 'company')) ranked.push({ tool: 'wiki.overview', sourceIds: sourcesOf('company') })
      return ranked.map((e, n) => ({ rank: n + 1, ...e }))
    },
  }
}

/** Reciprocal-rank fusion of ranked id lists (best first), k = 60 (the wiki search's RRF). */
function rrf(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>()
  for (const list of lists) list.forEach((id, n) => score.set(id, (score.get(id) ?? 0) + 1 / (k + n + 1)))
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

/** C, both (hybrid): each arm's distinct sources in evidence order, fused by reciprocal rank; one evidence per source. */
export function fuseArms(a: Arm, b: Arm): Arm {
  return {
    name: 'hybrid',
    retrieve: async (asker, question) => {
      const [ea, eb] = await Promise.all([a.retrieve(asker, question), b.retrieve(asker, question)])
      return rrf([topSources(ea, Number.POSITIVE_INFINITY), topSources(eb, Number.POSITIVE_INFINITY)]).map((id, n) => ({ rank: n + 1, tool: 'hybrid', sourceIds: [id] }))
    },
  }
}

export function resolveArm(name: ArmName, ctx: { f: CompanyFixture; crawls: Crawls; wiki?: WikiArmDeps }): Arm {
  if (name === 'a0') return a0Arm(ctx.f, ctx.crawls)
  if (name === 'wiki') {
    if (!ctx.wiki) throw new Error('arm wiki needs the compiled company wiki (evals/brain/wiki.ts compileEvalWiki, --mode chat --provider platform)')
    return wikiArm(ctx.wiki)
  }
  // hybrid = fuseArms(wikiArm(…), <the graph arm>) once W2 lands its graph arm here.
  if (name === 'hybrid') throw new Error(HYBRID_NEEDS_GRAPH)
  throw new Error('arm graph not built yet (W2)')
}

// ── Static recall ─────────────────────────────────────────────────────────

export const RECALL_K = 10

/** The first k distinct source ids, in evidence order (k = Infinity: all of them). */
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
