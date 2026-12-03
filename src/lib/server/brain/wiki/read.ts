import type { WikiIndex, WikiLogLine, WikiPageView, WikiRevisionView } from './types'
import { companyDb } from '$lib/server/db'
import type { AppDatabase } from '$lib/server/db/context'
import { renderIndex } from './index-view'
import * as store from './store'

/**
 * The wiki's reads (plan/phase-brain-wiki.md §4.2): what the brain puts in every turn (W4) and what
 * the `brain.wiki_*` read tools return. They run on the caller's handle — inside a request or a
 * withDbUser scope that is the member's, so RLS applies (every signed-in member reads the wiki).
 */

/** The index: every page's line grouped by kind (W4 puts `markdown` in every turn). */
export async function wikiIndex(db: AppDatabase = companyDb()): Promise<WikiIndex> {
  return renderIndex(await store.indexEntries(db))
}

/**
 * The live pages among `slugs`, in the order asked (unknown slugs are left out). An old slug of a
 * renamed page (brain_wiki_alias, W5) reads the page under its current slug.
 */
export async function wikiRead(db: AppDatabase, slugs: readonly string[]): Promise<WikiPageView[]> {
  const asked = [...new Set(slugs)]
  const aliases = await store.liveAliases(db)
  const wanted = [...new Set(asked.map((s) => aliases.get(s) ?? s))]
  const pages = await store.livePages(db, { slugs: [...new Set([...asked, ...wanted])] })
  const bySlug = new Map(pages.map((p) => [p.slug, p]))
  const seen = new Set<string>()
  return asked.flatMap((s) => {
    const p = bySlug.get(s) ?? bySlug.get(aliases.get(s) ?? s)
    if (!p || seen.has(p.slug)) return []
    seen.add(p.slug)
    const { id: _id, deletedAt: _d, ...view } = p
    return [view]
  })
}

/** The newest log lines, newest first (`[date] op | subject`). */
export async function wikiLog(db: AppDatabase, limit: number): Promise<WikiLogLine[]> {
  return store.readLog(db, limit)
}

/** Every revision of a page, newest first; null = no such page ever. */
export async function wikiHistory(db: AppDatabase, slug: string): Promise<WikiRevisionView[] | null> {
  return store.history(db, slug)
}
