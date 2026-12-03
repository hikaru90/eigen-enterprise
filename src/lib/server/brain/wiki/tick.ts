/**
 * The company wiki on the global job-queue tick (src/lib/server/job-queue/tick.ts;
 * plan/phase-brain-wiki.md W3): people pages from the org chart, then up to WIKI_TICK_ITEMS queued
 * intake items under the per-tick spend cap (./worker.ts). A failure is logged loudly and never
 * stops the rest of the tick.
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
    await runWikiPass({
      next: (limit) => port.nextItemsFor('wiki', limit, deps.db),
      compile: (item) => compileItem(item, deps),
      mark: (id, version, result) => port.markProcessed('wiki', id, version, result, deps.db),
      syncPeople: async () => syncPeoplePages(deps.db, await live.liveOrgPeople()),
      embedPages: () => embedStalePages(deps.db, live.liveEmbedPages, WIKI_EMBED_BATCH),
    })
  } catch (err) {
    console.error('[brain-wiki] pass failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
