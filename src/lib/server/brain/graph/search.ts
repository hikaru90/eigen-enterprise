import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { brainContent, brainContentEntity, brainEntity } from '$lib/server/db/company-graph.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { buildLexicalTsQuery } from '$lib/server/retrieval/lexical'
import { brainAccessCondition, type BrainReader } from './access'

/**
 * companyBrainSearch (plan/phase-brain-wiki.md W2 step 7): the company graph's retrieval for one
 * reader. Three candidate lists over brain_content, each with the reader's access condition inside
 * the SQL that picks candidates (access before ranking):
 *
 *   1. ANN on the content embedding (HNSW, iterative scan so the access filter cannot starve it);
 *   2. lexical (OR-joined tsquery, ts_rank_cd — the per-person lexical.ts recipe);
 *   3. entity-seeded expansion: entities whose label matches the query (lexically or by vector),
 *      then the contents the reader may read that mention them.
 *
 * Fused by reciprocal rank (k = 60), then the listwise reranker (retrieval/reranker.ts) orders the
 * top. Returns evidence with source refs (the intake item's module/kind/id + ref) so the eval can grade it.
 */

export type CompanyEvidence = {
  rank: number
  contentId: string
  score: number
  sourceModule: string
  sourceKind: string
  sourceId: string
  ref: string
  occurredAt: string
  text: string
  /** Which candidate lists found it. */
  via: Array<'vector' | 'lexical' | 'entity'>
}

export type SearchRow = { id: string; sealedText: string; ownerUserId: string | null; sourceModule: string; sourceKind: string; sourceId: string; ref: string; occurredAt: Date }

export type RerankFn = (readerId: string, query: string, candidates: Array<{ id: string; normalizedText: string; score: number }>, topK: number) => Promise<Array<{ id: string }>>

export type SearchDeps = {
  db: AppDatabase
  embed: (readerId: string, query: string) => Promise<number[]>
  unseal: (row: SearchRow) => Promise<string>
  rerank: RerankFn
}

export const CANDIDATES_PER_LIST = 40
export const SEED_ENTITIES = 8
export const SEED_ENTITY_MAX_DISTANCE = 0.3
export const RRF_K = 60
export const MAX_K = 50

const rowCols = {
  id: brainContent.id,
  sealedText: brainContent.sealedText,
  ownerUserId: brainContent.ownerUserId,
  sourceModule: brainContent.sourceModule,
  sourceKind: brainContent.sourceKind,
  sourceId: brainContent.sourceId,
  ref: brainContent.ref,
  occurredAt: brainContent.occurredAt,
}

export function rrfFuse(lists: Record<string, string[]>, k = RRF_K): Array<{ id: string; score: number; via: string[] }> {
  const acc = new Map<string, { score: number; via: string[] }>()
  for (const [name, ids] of Object.entries(lists)) {
    ids.forEach((id, i) => {
      const cur = acc.get(id) ?? { score: 0, via: [] }
      cur.score += 1 / (k + i + 1)
      cur.via.push(name)
      acc.set(id, cur)
    })
  }
  return [...acc.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
}

export async function vectorCandidates(db: AppDatabase, reader: BrainReader, embedding: number[], limit = CANDIDATES_PER_LIST): Promise<string[]> {
  const v = `[${embedding.join(',')}]`
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)`)
    const rows = await tx
      .select({ id: brainContent.id })
      .from(brainContent)
      .where(brainAccessCondition(brainContent.accessKeys, reader))
      .orderBy(sql`${brainContent.embedding} <=> ${v}::vector`)
      .limit(limit)
    return rows.map((r) => r.id)
  })
}

export async function lexicalCandidates(db: AppDatabase, reader: BrainReader, query: string, limit = CANDIDATES_PER_LIST): Promise<string[]> {
  const ts = buildLexicalTsQuery(query)
  if (!ts) return []
  const q = sql`to_tsquery('simple', ${ts})`
  const rank = sql`ts_rank_cd(${brainContent.tsv}, ${q})`
  const rows = await db
    .select({ id: brainContent.id })
    .from(brainContent)
    .where(and(brainAccessCondition(brainContent.accessKeys, reader), sql`${brainContent.tsv} @@ ${q}`))
    .orderBy(desc(rank), brainContent.id)
    .limit(limit)
  return rows.map((r) => r.id)
}

/** Entities the query names (label tokens or label vector), then the reader-visible contents mentioning them. */
export async function entityCandidates(db: AppDatabase, reader: BrainReader, query: string, embedding: number[], limit = CANDIDATES_PER_LIST): Promise<string[]> {
  const ts = buildLexicalTsQuery(query)
  const v = `[${embedding.join(',')}]`
  const lexical = ts ? sql`to_tsvector('simple', ${brainEntity.label}) @@ to_tsquery('simple', ${ts})` : sql`false`
  const seeds = await db
    .select({ id: brainEntity.id })
    .from(brainEntity)
    .where(and(isNull(brainEntity.mergedInto), or(lexical, sql`${brainEntity.embedding} <=> ${v}::vector <= ${SEED_ENTITY_MAX_DISTANCE}`)))
    .orderBy(sql`${brainEntity.embedding} <=> ${v}::vector NULLS LAST`)
    .limit(SEED_ENTITIES)
  if (seeds.length === 0) return []
  const rows = await db
    .select({ id: brainContent.id, n: sql<number>`count(*)::int` })
    .from(brainContentEntity)
    .innerJoin(brainContent, eq(brainContent.id, brainContentEntity.contentId))
    .where(
      and(
        inArray(
          brainContentEntity.entityId,
          seeds.map((s) => s.id),
        ),
        brainAccessCondition(brainContentEntity.accessKeys, reader),
        brainAccessCondition(brainContent.accessKeys, reader),
      ),
    )
    .groupBy(brainContent.id, brainContent.occurredAt)
    .orderBy(desc(sql`count(*)`), desc(brainContent.occurredAt))
    .limit(limit)
  return rows.map((r) => r.id)
}

export async function companyBrainSearch(reader: BrainReader, query: string, k: number, deps: SearchDeps): Promise<CompanyEvidence[]> {
  if (!query.trim()) throw new Error('brain.search needs a query.')
  if (!Number.isInteger(k) || k < 1 || k > MAX_K) throw new Error(`brain.search: k must be 1–${MAX_K}.`)
  const embedding = await deps.embed(reader.userId, query)
  const [vector, lexical, entity] = await Promise.all([
    vectorCandidates(deps.db, reader, embedding),
    lexicalCandidates(deps.db, reader, query),
    entityCandidates(deps.db, reader, query, embedding),
  ])
  const fused = rrfFuse({ vector, lexical, entity }).slice(0, Math.max(k * 2, 10))
  if (fused.length === 0) return []
  const rows = await deps.db
    .select(rowCols)
    .from(brainContent)
    .where(
      and(
        inArray(
          brainContent.id,
          fused.map((f) => f.id),
        ),
        brainAccessCondition(brainContent.accessKeys, reader),
      ),
    )
  const byId = new Map(rows.map((r) => [r.id, r]))
  const texts = new Map<string, string>()
  for (const r of rows) texts.set(r.id, await deps.unseal(r))
  const candidates = fused.filter((f) => byId.has(f.id)).map((f) => ({ id: f.id, normalizedText: texts.get(f.id)!, score: f.score }))
  const ordered = await deps.rerank(reader.userId, query, candidates, k)
  const fusedById = new Map(fused.map((f) => [f.id, f]))
  return ordered.slice(0, k).map((c, i) => {
    const r = byId.get(c.id)
    if (!r) throw new Error(`brain.search: the reranker returned an id that was not a candidate (${c.id})`)
    const f = fusedById.get(c.id)!
    return {
      rank: i + 1,
      contentId: r.id,
      score: f.score,
      sourceModule: r.sourceModule,
      sourceKind: r.sourceKind,
      sourceId: r.sourceId,
      ref: r.ref,
      occurredAt: r.occurredAt.toISOString(),
      text: texts.get(r.id)!,
      via: f.via as CompanyEvidence['via'],
    }
  })
}
