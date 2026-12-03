import type { WikiCitedSource, WikiIndex, WikiLogLine, WikiPageKind, WikiReadPage, WikiRevisionView } from './types'
import { companyDb } from '$lib/server/db'
import type { AppDatabase } from '$lib/server/db/context'
import { renderIndex } from './index-view'
import { parsePage } from './markdown'
import * as store from './store'

/**
 * The wiki's reads (plan/phase-brain-wiki.md §4.2): what the brain puts in every turn (W4) and what
 * the `brain.wiki_*` read tools return. They run on the caller's handle — inside a request or a
 * withDbUser scope that is the member's, so RLS applies (every signed-in member reads the wiki).
 */

/**
 * The index: every page's line grouped by kind (W4 puts it in the turn, ./turn-context.ts). With
 * `kind`, only that kind's lines: the second level once the index outgrows the turn budget.
 */
export async function wikiIndex(db: AppDatabase = companyDb(), opts: { kind?: WikiPageKind } = {}): Promise<WikiIndex> {
  const entries = await store.indexEntries(db)
  return renderIndex(opts.kind ? entries.filter((e) => e.kind === opts.kind) : entries)
}

/**
 * The live pages among `slugs`, in the order asked (unknown slugs are left out), each with its
 * sections' cited sources (module / kind / id, ref, title), so an answer can cite the original.
 * Sources the reader may not see (RLS on brain_item) are left out.
 */
export async function wikiRead(db: AppDatabase, slugs: readonly string[]): Promise<WikiReadPage[]> {
  const pages = await store.livePages(db, { slugs: [...new Set(slugs)] })
  const bySlug = new Map(pages.map((p) => [p.slug, p]))
  const cited = await store.citedSources(db, pages.map((p) => p.id))
  return [...new Set(slugs)].flatMap((s) => {
    const p = bySlug.get(s)
    if (!p) return []
    const { id, deletedAt: _d, ...view } = p
    const sections = parsePage(p.body).sections.map((sec) => ({
      anchor: sec.anchor,
      heading: sec.heading,
      sources: sec.cites.flatMap((itemId): WikiCitedSource[] => {
        const c = cited.get(`${id}\u0000${sec.anchor}\u0000${itemId}`)
        return c ? [c] : []
      }),
    }))
    return [{ ...view, sections }]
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
