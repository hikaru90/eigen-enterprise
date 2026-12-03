import type { WikiPageKind } from './types'
import { and, asc, eq, isNull, ne, or, sql } from 'drizzle-orm'
import { brainWikiPage, brainWikiPageEmbedding } from '$lib/server/db/company-wiki.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { buildLexicalTsQuery } from '$lib/server/retrieval/lexical'

/**
 * brain.wiki_search (plan/phase-brain-wiki.md §4.2, W4): hybrid search over the live wiki pages —
 * lexical (tsvector over title + index line + body, OR-joined query tokens like Memory's lexical
 * search) and vector (each page's embedding, computed by the wiki pass from the page's current
 * version), fused by reciprocal rank (RRF). A page whose embedding is stale or missing is found
 * lexically only until the pass embeds it. Reads run on the caller's handle (RLS: members).
 */

export const RRF_K = 60
/** Candidates per arm before fusion. */
export const WIKI_SEARCH_CANDIDATES = 40
/** Characters of a page embedded (title, index line, then body). */
export const WIKI_EMBED_CHARS = 8_000
/** Pages embedded per wiki pass (one gateway batch). */
export const WIKI_EMBED_BATCH = 32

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

const pageDoc = sql`to_tsvector('simple', ${brainWikiPage.title} || ' ' || ${brainWikiPage.indexLine} || ' ' || ${brainWikiPage.body})`

type Row = { id: string; slug: string; kind: WikiPageKind; title: string; indexLine: string }
const cols = { id: brainWikiPage.id, slug: brainWikiPage.slug, kind: brainWikiPage.kind, title: brainWikiPage.title, indexLine: brainWikiPage.indexLine }

export async function wikiSearch(db: AppDatabase, query: string, k: number, deps: { embedQuery(query: string): Promise<number[]> }): Promise<WikiSearchHit[]> {
  const q = query.trim()
  if (!q) throw new Error('brain.wiki_search needs a query.')
  const tsq = buildLexicalTsQuery(q)
  const lexical: Row[] = tsq
    ? ((await db
        .select(cols)
        .from(brainWikiPage)
        .where(and(isNull(brainWikiPage.deletedAt), sql`${pageDoc} @@ to_tsquery('simple', ${tsq})`))
        .orderBy(sql`ts_rank_cd(${pageDoc}, to_tsquery('simple', ${tsq})) desc`, asc(brainWikiPage.slug))
        .limit(WIKI_SEARCH_CANDIDATES)) as Row[])
    : []
  const vec = JSON.stringify(await deps.embedQuery(q))
  const vector = (await db
    .select(cols)
    .from(brainWikiPage)
    .innerJoin(brainWikiPageEmbedding, and(eq(brainWikiPageEmbedding.pageId, brainWikiPage.id), eq(brainWikiPageEmbedding.pageVersion, brainWikiPage.version)))
    .where(isNull(brainWikiPage.deletedAt))
    .orderBy(sql`${brainWikiPageEmbedding.embedding} <=> ${vec}::vector`, asc(brainWikiPage.slug))
    .limit(WIKI_SEARCH_CANDIDATES)) as Row[]
  const rows = new Map([...lexical, ...vector].map((r) => [r.id, r]))
  return rrfFuse([lexical.map((r) => r.id), vector.map((r) => r.id)])
    .slice(0, k)
    .map((f) => {
      const r = rows.get(f.id)!
      return { slug: r.slug, kind: r.kind, title: r.title, indexLine: r.indexLine, score: f.score, lexicalRank: f.ranks[0]!, vectorRank: f.ranks[1]! }
    })
}

/**
 * The wiki pass's embedding step (admin pool): live pages with no embedding of their current
 * version get one, up to `limit` per call, in one batch. Returns how many were embedded.
 */
export async function embedStalePages(db: AppDatabase, embed: (texts: string[]) => Promise<number[][]>, limit: number): Promise<number> {
  const stale = await db
    .select({ id: brainWikiPage.id, version: brainWikiPage.version, title: brainWikiPage.title, indexLine: brainWikiPage.indexLine, body: brainWikiPage.body })
    .from(brainWikiPage)
    .leftJoin(brainWikiPageEmbedding, eq(brainWikiPageEmbedding.pageId, brainWikiPage.id))
    .where(and(isNull(brainWikiPage.deletedAt), or(isNull(brainWikiPageEmbedding.pageId), ne(brainWikiPageEmbedding.pageVersion, brainWikiPage.version))))
    .orderBy(asc(brainWikiPage.slug))
    .limit(limit)
  if (stale.length === 0) return 0
  const vectors = await embed(stale.map(pageEmbeddingText))
  if (vectors.length !== stale.length) throw new Error(`Wiki embeddings: asked for ${stale.length}, got ${vectors.length}.`)
  for (const [n, p] of stale.entries()) {
    await db
      .insert(brainWikiPageEmbedding)
      .values({ pageId: p.id, pageVersion: p.version, embedding: vectors[n]! })
      .onConflictDoUpdate({ target: brainWikiPageEmbedding.pageId, set: { pageVersion: p.version, embedding: vectors[n]!, embeddedAt: sql`now()` } })
  }
  return stale.length
}
