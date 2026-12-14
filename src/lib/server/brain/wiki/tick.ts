import { randomUUID } from 'node:crypto'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The company wiki on the global job-queue tick (src/lib/server/job-queue/tick.ts;
 * plan/phase-brain-wiki.md W3/W5): rows written before the wiki sealed at rest are sealed (a no-op
 * once done); people pages from the org chart, then up to BRAIN_INTAKE_ITEMS_PER_PASS queued intake items under
 * the per-tick spend cap, then the pages whose version moved on are embedded for brain.wiki_search
 * (W4) (./worker.ts); then, once per company night from the owner's overnight
 * time on, the lint (./lint.ts) under its own spend cap. A failure is logged loudly and never stops
 * the rest of the tick.
 */
export async function tickBrainWiki(): Promise<void> {
  try {
    const [{ runWikiPass }, { compileItem, syncPeoplePages }, { embedStalePages, WIKI_EMBED_BATCH }, live, port] = await Promise.all([
      import('./worker'),
      import('./compile'),
      import('./search'),
      import('./live'),
      import('$lib/server/brain/intake/port'),
    ])
    const deps = await live.liveCompileDeps()
    const { sealPlainWiki } = await import('./store')
    const sealed = await sealPlainWiki(deps.db)
    if (sealed > 0) console.info('[brain-wiki] sealed plain wiki rows at rest', { sealed })
    await closeBrainQuestionsOnce(deps.db).catch((err) =>
      console.error('[brain-wiki] closing the brain\'s questions to members failed', { message: err instanceof Error ? err.message : String(err) }),
    )
    await mergeDuplicatesOnce(deps.db).catch((err) =>
      console.error('[brain-wiki] merging duplicate pages failed', { message: err instanceof Error ? err.message : String(err) }),
    )
    await runWikiPass({
      next: (limit) => port.claimItemsFor('wiki', limit, deps.db),
      compile: (item) => compileItem(item, deps),
      mark: (id, version, result) => port.markProcessed('wiki', id, version, result, deps.db),
      release: (ids) => port.releaseClaims('wiki', ids, deps.db),
      record: (pass) => port.recordPass(pass, deps.db),
      syncPeople: async () => syncPeoplePages(deps.db, await live.liveOrgPeople()),
      embedPages: () => embedStalePages(deps.db, live.liveEmbedPages, WIKI_EMBED_BATCH),
    })
    await tickWikiLint(deps.db)
  } catch (err) {
    console.error('[brain-wiki] pass failed', { message: err instanceof Error ? err.message : String(err) })
  }
}

/** The mark of the one-shot merge of pages a re-ingested item had duplicated (2026-12-10). */
export const MERGE_DUPLICATES_MARK = 'once:merge-duplicate-pages-2026-12-10'

/**
 * Once per company (marked in the same transaction, so a failure rolls the mark back and the next
 * tick tries again; no model calls): merges the `-2`/`-3` pages that re-ingested items opened
 * before ingest reused the item's own page (store.mergeDuplicatePages).
 */
export async function mergeDuplicatesOnce(db: AppDatabase): Promise<void> {
  const store = await import('./store')
  if (await store.hasMark(db, MERGE_DUPLICATES_MARK)) return
  const merged = await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    if (!(await store.markOnce(t, MERGE_DUPLICATES_MARK, new Date().toISOString().slice(0, 10)))) return new Map<string, string>()
    return store.mergeDuplicatePages(t, randomUUID())
  })
  if (merged.size > 0) console.info('[brain-wiki] merged duplicate pages', { merged: Object.fromEntries(merged) })
}

/** The mark of the one-shot close of the questions the company brain asked members (wish 8581d484). */
export const CLOSE_BRAIN_QUESTIONS_MARK = 'once:close-brain-questions-2026-12-14'

/**
 * Wish 8581d484 (Ony): questions to members are people asking people; the nightly lint asks no one
 * any more. Once per company, the brain's questions still open are closed through the questions
 * service (answers kept, notifications withdrawn as closing does), then marked; a failure leaves the
 * mark unset and the next tick tries again (closing is idempotent: only open ones are touched).
 */
export async function closeBrainQuestionsOnce(db: AppDatabase): Promise<void> {
  const store = await import('./store')
  if (await store.hasMark(db, CLOSE_BRAIN_QUESTIONS_MARK)) return
  const [{ closeBrainQuestions }, { teamQuestionDeps }] = await Promise.all([
    import('$lib/server/memory/team-questions/service'),
    import('$lib/server/memory/team-questions/live'),
  ])
  const closed = await closeBrainQuestions(await teamQuestionDeps())
  await store.markOnce(db, CLOSE_BRAIN_QUESTIONS_MARK, new Date().toISOString().slice(0, 10))
  if (closed > 0) console.info('[brain-wiki] closed the brain\'s questions to members', { closed })
}

async function tickWikiLint(db: AppDatabase): Promise<void> {
  const [{ companyOwnerId }, live, { lintNight }, store, { lintWiki }] = await Promise.all([
    import('$lib/server/llm/company-provider'),
    import('./live'),
    import('./night'),
    import('./store'),
    import('./lint'),
  ])
  const owner = await companyOwnerId()
  if (!owner) return
  const night = lintNight(new Date(), await live.liveLintSchedule(db, owner))
  // Marked before it runs: a failing lint is logged and waits for the next night, never retried
  // every tick (each try costs model calls).
  if (!night || !(await store.markOnce(db, `night:${night}`, night))) return
  try {
    const report = await lintWiki(await live.liveLintDeps(db, night))
    console.info('[brain-wiki] nightly lint', { night, written: report.written.length, removed: report.removed.length, spentUsd: report.spentUsd, capped: report.capped })
  } catch (err) {
    console.error('[brain-wiki] nightly lint failed', { night, message: err instanceof Error ? err.message : String(err) })
  }
}
