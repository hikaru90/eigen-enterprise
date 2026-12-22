import type { WikiArmDeps } from './arms'
import type { EvalCompany } from './harness'
import type { CompanyFixture, MemberKey } from './types'
import { listSources } from './fixture/audience'

/**
 * The eval company's wiki (plan/phase-brain-wiki.md W4, arm B): reported, compiled and embedded
 * with the real pipeline before the questions run. Real model calls (Clef + the LLM + embeddings),
 * so only --mode chat --provider platform reaches here (arms.ts assertArmRunnable). App modules
 * are imported lazily: the harness has pointed the env at the eval database by then.
 */

/** A compile that costs more than this is stopped loud (the fixture compiles for well under it). */
export const EVAL_WIKI_MAX_USD = 5
const PASS_ITEMS = 25

export type EvalWikiResult = { items: number; spentUsd: number; pages: number; embedded: number }

/**
 * 1. reports everything the fixture shares with the whole company into the intake (the W1
 *    reporters' backfills: Memory, Drive, Messages, Website — what `brain.intake_backfill` runs);
 * 2. runs the W3 wiki pass until the wiki's queue is empty (people pages included); the first
 *    failed item fails the run loud with its error;
 * 3. embeds every page for brain.wiki_search.
 */
export async function compileEvalWiki(): Promise<EvalWikiResult> {
  const [{ backfillMemory }, { brainBackfills }, { runWikiPass }, { compileItem, syncPeoplePages }, { embedStalePages, WIKI_EMBED_BATCH }, live, port, { wikiIndex }] = await Promise.all([
    import('../../src/lib/core-modules/memory/brain-report'),
    import('$lib/server/brain/intake/backfill'),
    import('$lib/server/brain/wiki/worker'),
    import('$lib/server/brain/wiki/compile'),
    import('$lib/server/brain/wiki/search'),
    import('$lib/server/brain/wiki/live'),
    import('$lib/server/brain/intake/port'),
    import('$lib/server/brain/wiki/read'),
  ])
  await backfillMemory()
  const backfills = brainBackfills()
  for (const module of ['drive', 'messages']) {
    if (!backfills.some(([id]) => id === module)) throw new Error(`the eval company's ${module} module provides no brain backfill: is it loaded?`)
  }
  for (const [, backfill] of backfills) await backfill()

  const deps = await live.liveCompileDeps()
  let items = 0
  let spentUsd = 0
  let lastError: string | null = null
  for (;;) {
    const pass = await runWikiPass(
      {
        next: (limit) => port.nextItemsFor('wiki', limit, deps.db),
        compile: (item) => compileItem(item, deps),
        mark: (id, version, result) => {
          if (!result.ok) lastError = `${id}@${version}: ${result.error}`
          return port.markProcessed('wiki', id, version, result, deps.db)
        },
        syncPeople: async () => syncPeoplePages(deps.db, await live.liveOrgPeople()),
        embedPages: async () => 0,
      },
      { limit: PASS_ITEMS, spendCapUsd: EVAL_WIKI_MAX_USD - spentUsd },
    )
    items += pass.compiled
    spentUsd += pass.spentUsd
    if (pass.failed > 0) throw new Error(`compiling the eval company's wiki failed: ${lastError ?? 'unknown item'}`)
    if (pass.capped || spentUsd >= EVAL_WIKI_MAX_USD) throw new Error(`compiling the eval company's wiki cost more than ${EVAL_WIKI_MAX_USD} USD; stopped`)
    if (pass.compiled === 0) break
  }
  let embedded = 0
  for (let n = await embedStalePages(deps.db, live.liveEmbedPages, WIKI_EMBED_BATCH); n > 0; n = await embedStalePages(deps.db, live.liveEmbedPages, WIKI_EMBED_BATCH)) embedded += n
  const pages = (await wikiIndex(deps.db)).pages
  if (pages === 0) throw new Error('the eval company’s wiki compiled to no page: nothing for arm wiki to measure')
  return { items, spentUsd, pages, embedded }
}

/** Arm B's seams on the eval company: the asker's brain.wiki_search and brain.wiki_read; intake items → fixture sources by marker. */
export function evalWikiArmDeps(company: EvalCompany, f: CompanyFixture): WikiArmDeps {
  const sources = listSources(f)
  return {
    search: async (asker: MemberKey, question: string) => {
      const out = (await company.exec(asker, 'brain.wiki_search', { query: question.slice(0, 500), k: 10 })) as { hits: { slug: string }[] }
      return out.hits.map((h) => h.slug)
    },
    read: async (asker: MemberKey, slugs: string[]) => {
      const out = (await company.exec(asker, 'brain.wiki_read', { slugs })) as { pages: { slug: string; sections: { sources: { itemId: string }[] }[] }[] }
      return out.pages
    },
    fixtureSourcesOf: async (itemIds: string[]) => {
      // The harness reads the cited items' text (admin pool) to find the fixture markers in them: provenance, not meaning.
      const [{ citableItems }, { brainIntakeDb }] = await Promise.all([import('$lib/server/brain/wiki/store'), import('$lib/server/brain/intake/port')])
      const items = await citableItems(await brainIntakeDb(), itemIds)
      return new Map(itemIds.map((id) => {
        const it = items.get(id)
        const text = it ? `${it.title}\n${it.text}` : ''
        return [id, sources.filter((s) => text.includes(s.marker)).map((s) => s.id)]
      }))
    },
  }
}
