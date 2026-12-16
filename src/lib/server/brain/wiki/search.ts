import type { WikiPageKind } from './types'
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { EMBEDDING_MAX_INPUTS_PER_CALL } from '$lib/ai/embedding-batch'
import { runWithTrace } from '$lib/server/activity/trace-context'
import { brainItem } from '$lib/server/db/brain-intake.schema'
import { brainWikiPage, brainWikiPageEmbedding, brainWikiRevision } from '$lib/server/db/company-wiki.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { livePages, rankOpened, type StoredPage } from './store'

/**
 * brain.wiki_search (plan/phase-brain-wiki.md §4.2, W4): hybrid search over the live wiki pages —
 * lexical (the live pages opened — title, index line and body are sealed at rest, W5 — and ranked
 * by Postgres full-text functions over the opened text passed as a parameter, store.rankOpened;
 * no plaintext tsvector is stored or indexed) and vector (each page's embedding, computed by the wiki pass from the page's current
 * version), fused by reciprocal rank (RRF). A page whose embedding is stale or missing is found
 * lexically only until the pass embeds it. Reads run on the caller's handle (RLS: members).
 */

export const RRF_K = 60
/** Candidates per arm before fusion. */
export const WIKI_SEARCH_CANDIDATES = 40
/** Characters of a page embedded (title, index line, then body). */
export const WIKI_EMBED_CHARS = 8_000
/** Pages embedded per wiki pass (one gateway batch, at the gateway embedding model's per-call limit). */
export const WIKI_EMBED_BATCH = EMBEDDING_MAX_INPUTS_PER_CALL

export type WikiSearchHit = { slug: string; kind: WikiPageKind; title: string; indexLine: string; score: number; lexicalRank: number | null; vectorRank: number | null }

/** Reciprocal-rank fusion of ranked id lists (best first): Σ 1/(k + rank), rank from 1. Ties keep first-seen order. */
export function rrfFuse(lists: readonly (readonly string[])[], k: number = RRF_K): { id: string; score: number; ranks: (number | null)[] }[] {
  const byId = new Map<string, { id: string; score: number; ranks: (number | null)[]; first: number }>()
  let seen = 0
  lists.forEach((list, li) => {
    list.forEach((id, n) => {
      let e = byId.get(id)
      if (!e) {
        e = { id, score: 0, ranks: lists.map(() => null), first: seen++ }
        byId.set(id, e)
      }
      if (e.ranks[li] !== null) return
      e.ranks[li] = n + 1
      e.score += 1 / (k + n + 1)
    })
  })
  return [...byId.values()].sort((a, b) => b.score - a.score || a.first - b.first).map(({ id, score, ranks }) => ({ id, score, ranks }))
}

/** The text a page is embedded from. */
export function pageEmbeddingText(p: { title: string; indexLine: string; body: string }): string {
  return `${p.title}\n${p.indexLine}\n\n${p.body}`.slice(0, WIKI_EMBED_CHARS)
}

type Row = { id: string; slug: string; kind: WikiPageKind; title: string; indexLine: string }

export async function wikiSearch(db: AppDatabase, query: string, k: number, deps: { embedQuery(query: string): Promise<number[]> }): Promise<WikiSearchHit[]> {
  const q = query.trim()
  if (!q) throw new Error('brain.wiki_search needs a query.')
  const pages = await livePages(db)
  const lexical: Row[] = (await rankOpened(db, pages.map((p) => `${p.title} ${p.indexLine} ${p.body}`), q))
    .map((r) => ({ page: pages[r.n]!, rank: r.rank }))
    .sort((x, y) => y.rank - x.rank || x.page.slug.localeCompare(y.page.slug))
    .slice(0, WIKI_SEARCH_CANDIDATES)
    .map((r) => r.page)
  const opened = new Map(pages.map((p) => [p.id, p]))
  const vec = JSON.stringify(await deps.embedQuery(q))
  const vector = (await db
    .select({ id: brainWikiPage.id })
    .from(brainWikiPage)
    .innerJoin(brainWikiPageEmbedding, and(eq(brainWikiPageEmbedding.pageId, brainWikiPage.id), eq(brainWikiPageEmbedding.pageVersion, brainWikiPage.version)))
    .where(isNull(brainWikiPage.deletedAt))
    .orderBy(sql`${brainWikiPageEmbedding.embedding} <=> ${vec}::vector`, asc(brainWikiPage.slug))
    .limit(WIKI_SEARCH_CANDIDATES)).flatMap((r) => opened.get(r.id) ?? [])
  const rows = new Map<string, Row>([...lexical, ...vector].map((r) => [r.id, r]))
  return rrfFuse([lexical.map((r) => r.id), vector.map((r) => r.id)])
    .slice(0, k)
    .map((f) => {
      const r = rows.get(f.id)!
      return { slug: r.slug, kind: r.kind, title: r.title, indexLine: r.indexLine, score: f.score, lexicalRank: f.ranks[0]!, vectorRank: f.ranks[1]! }
    })
}

/**
 * What caused each page's current version, when a reply did: the revision that wrote it names the
 * intake item and item version it compiled (brain_wiki_revision), and the item records the trace of
 * the change that reported that version (brain_item.cause_trace_id). Only while the item still is at
 * that version is its cause the page's: once it moved on, its cause is the newer change's, and the
 * page's is unknown — left out, never guessed. Pages written from no item (people pages, the lint,
 * a filed answer, a revert) have no cause either.
 */
export async function pageCauses(db: AppDatabase, pages: readonly { id: string; version: number }[]): Promise<Map<string, string>> {
  if (pages.length === 0) return new Map()
  const rows = await db
    .select({ pageId: brainWikiRevision.pageId, version: brainWikiRevision.version, cause: brainItem.causeTraceId })
    .from(brainWikiRevision)
    .innerJoin(brainItem, and(eq(brainItem.id, brainWikiRevision.brainItemId), eq(brainItem.version, brainWikiRevision.brainItemVersion)))
    .where(inArray(brainWikiRevision.pageId, pages.map((p) => p.id)))
  const current = new Map(pages.map((p) => [p.id, p.version]))
  const causes = new Map<string, string>()
  for (const r of rows) if (r.cause && current.get(r.pageId) === r.version) causes.set(r.pageId, r.cause)
  return causes
}

/**
 * The wiki pass's embedding step (admin pool): live pages with no embedding of their current
 * version get one, up to `limit` per call. Returns how many were embedded.
 *
 * One gateway batch per cause (pageCauses): the pages a reply's change rewrote are embedded under
 * that reply's trace, so their cost row is the reply's, exactly as the gateway reported it; pages
 * of no cause share one batch outside any trace. Embeddings are priced per input token, so
 * splitting the batch by cause costs the same as one batch — no share of one call is apportioned.
 */
export async function embedStalePages(db: AppDatabase, embed: (texts: string[]) => Promise<number[][]>, limit: number): Promise<number> {
  const ids = await db
    .select({ id: brainWikiPage.id })
    .from(brainWikiPage)
    .leftJoin(brainWikiPageEmbedding, eq(brainWikiPageEmbedding.pageId, brainWikiPage.id))
    .where(and(isNull(brainWikiPage.deletedAt), or(isNull(brainWikiPageEmbedding.pageId), ne(brainWikiPageEmbedding.pageVersion, brainWikiPage.version))))
    .orderBy(asc(brainWikiPage.slug))
    .limit(limit)
  // Sealed at rest (W5): the pages are opened to embed them; the vectors are stored like brain_content's.
  const stale: StoredPage[] = ids.length ? await livePages(db, { ids: ids.map((r) => r.id) }) : []
  if (stale.length === 0) return 0
  const causes = await pageCauses(db, stale)
  const byCause = new Map<string | null, StoredPage[]>()
  for (const p of stale) {
    const cause = causes.get(p.id) ?? null
    byCause.set(cause, [...(byCause.get(cause) ?? []), p])
  }
  for (const [cause, pages] of byCause) {
    const batch = () => embed(pages.map(pageEmbeddingText))
    const vectors = await (cause ? runWithTrace(cause, batch) : batch())
    if (vectors.length !== pages.length) throw new Error(`Wiki embeddings: asked for ${pages.length}, got ${vectors.length}.`)
    for (const [n, p] of pages.entries()) {
      await db
        .insert(brainWikiPageEmbedding)
        .values({ pageId: p.id, pageVersion: p.version, embedding: vectors[n]! })
        .onConflictDoUpdate({ target: brainWikiPageEmbedding.pageId, set: { pageVersion: p.version, embedding: vectors[n]!, embeddedAt: sql`now()` } })
    }
  }
  return stale.length
}
