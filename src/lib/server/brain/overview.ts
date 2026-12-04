import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { brainReaderKeys, type BrainReader } from './graph/access'
import { openBrainValue } from './intake/seal'
import { intakeStatus } from './intake/store'
import { BRAIN_CONSUMERS, type BrainConsumer } from './intake/types'

/**
 * The company brain at a glance (owner, 2026-12-04: "an overview of the embeddings, of the graph, and
 * how much of the information, split by module, is in embeddings, in the graph and in the LLM wiki").
 *
 * - `brainOverview`: counts only, per reporting module and kind, across every audience (the admin's
 *   brain.overview, on the intake's admin pool like brain.intake_status): reported items, embedded
 *   items (brain_content), what the graph made of them (entities, mentions, activity) and what the
 *   wiki cites (items, pages, citations), with both compilers' queues. No titles or text.
 * - `brainGraphMap` / `brainEmbeddingMap`: what one reader may see (their access keys, inside the
 *   SQL), for the overview's two maps (brain.graph_map, brain.embedding_map).
 */

export type BrainOverviewQueue = { pending: number; processed: number; failed: number }

export type BrainOverviewRow = {
  sourceModule: string
  sourceKind: string
  /** Live (not deleted) items the module reported. */
  items: number
  /** Items with a vector in the company graph's content (brain_content). */
  embedded: number
  /** `linkedItems`: items linked to at least one entity. */
  graph: BrainOverviewQueue & { linkedItems: number; entities: number; mentions: number; activity: number }
  wiki: BrainOverviewQueue & { citedItems: number; pages: number; citations: number }
}

export type BrainOverview = {
  rows: BrainOverviewRow[]
  /** Live entities per kind (merged ones left out) and how many carry a label vector. */
  entities: Array<{ kind: string; count: number; embedded: number }>
  /** Live wiki pages per kind. */
  wikiPages: Array<{ kind: string; count: number }>
  /** Live wiki pages' vectors: of the current version, of an older one, none yet. */
  wikiEmbeddings: { current: number; stale: number; missing: number }
}

type Rows<T> = T[]
const rows = <T>(r: unknown) => r as Rows<T>
const keyOf = (m: string, k: string) => `${m}/${k}`

export async function brainOverview(db: AppDatabase): Promise<BrainOverview> {
  const [status, embedded, graph, activity, wiki, entities, pages, pageVectors] = await Promise.all([
    intakeStatus(db),
    db.execute(sql`SELECT source_module AS m, source_kind AS k, count(*)::int AS n FROM brain_content GROUP BY 1, 2`),
    db.execute(sql`
      SELECT c.source_module AS m, c.source_kind AS k, count(DISTINCT ce.content_id)::int AS linked,
             count(DISTINCT ce.entity_id)::int AS entities, count(*)::int AS mentions
      FROM brain_content_entity ce JOIN brain_content c ON c.id = ce.content_id GROUP BY 1, 2`),
    db.execute(sql`
      SELECT c.source_module AS m, c.source_kind AS k, count(*)::int AS n
      FROM brain_activity a JOIN brain_content c ON c.id = a.content_id GROUP BY 1, 2`),
    db.execute(sql`
      SELECT i.source_module AS m, i.source_kind AS k, count(DISTINCT w.brain_item_id)::int AS items,
             count(DISTINCT w.page_id)::int AS pages, count(*)::int AS citations
      FROM brain_wiki_citation w
      JOIN brain_item i ON i.id = w.brain_item_id
      JOIN brain_wiki_page p ON p.id = w.page_id AND p.deleted_at IS NULL
      GROUP BY 1, 2`),
    db.execute(sql`
      SELECT kind, count(*)::int AS count, count(embedding)::int AS embedded
      FROM brain_entity WHERE merged_into IS NULL GROUP BY 1 ORDER BY 2 DESC, 1`),
    db.execute(sql`SELECT kind, count(*)::int AS count FROM brain_wiki_page WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC, 1`),
    db.execute(sql`
      SELECT count(*) FILTER (WHERE e.page_id IS NOT NULL AND e.page_version = p.version)::int AS current,
             count(*) FILTER (WHERE e.page_id IS NOT NULL AND e.page_version <> p.version)::int AS stale,
             count(*) FILTER (WHERE e.page_id IS NULL)::int AS missing
      FROM brain_wiki_page p LEFT JOIN brain_wiki_page_embedding e ON e.page_id = p.id
      WHERE p.deleted_at IS NULL`),
  ])

  const byKey = new Map<string, BrainOverviewRow>()
  const row = (m: string, k: string): BrainOverviewRow => {
    const key = keyOf(m, k)
    let r = byKey.get(key)
    if (!r) {
      r = {
        sourceModule: m,
        sourceKind: k,
        items: 0,
        embedded: 0,
        graph: { pending: 0, processed: 0, failed: 0, linkedItems: 0, entities: 0, mentions: 0, activity: 0 },
        wiki: { pending: 0, processed: 0, failed: 0, citedItems: 0, pages: 0, citations: 0 },
      }
      byKey.set(key, r)
    }
    return r
  }
  for (const s of status) {
    const r = row(s.sourceModule, s.sourceKind)
    r.items = s.items
    for (const c of BRAIN_CONSUMERS as readonly BrainConsumer[]) Object.assign(r[c], s.consumers[c])
  }
  for (const e of rows<{ m: string; k: string; n: number }>(embedded)) row(e.m, e.k).embedded = e.n
  for (const g of rows<{ m: string; k: string; linked: number; entities: number; mentions: number }>(graph)) {
    const r = row(g.m, g.k)
    r.graph.linkedItems = g.linked
    r.graph.entities = g.entities
    r.graph.mentions = g.mentions
  }
  for (const a of rows<{ m: string; k: string; n: number }>(activity)) row(a.m, a.k).graph.activity = a.n
  for (const w of rows<{ m: string; k: string; items: number; pages: number; citations: number }>(wiki)) {
    const r = row(w.m, w.k)
    r.wiki.citedItems = w.items
    r.wiki.pages = w.pages
    r.wiki.citations = w.citations
  }
  const [vectors] = rows<{ current: number; stale: number; missing: number }>(pageVectors)
  return {
    rows: [...byKey.values()].sort((a, b) => keyOf(a.sourceModule, a.sourceKind).localeCompare(keyOf(b.sourceModule, b.sourceKind))),
    entities: rows<{ kind: string; count: number; embedded: number }>(entities),
    wikiPages: rows<{ kind: string; count: number }>(pages),
    wikiEmbeddings: vectors ?? { current: 0, stale: 0, missing: 0 },
  }
}

/** `<column> && ARRAY[reader keys]`: the reader may see the row (graph/access.ts, the one filter). */
function readable(column: string, reader: BrainReader) {
  const keys = brainReaderKeys(reader)
  return sql`${sql.raw(column)} && ARRAY[${sql.join(
    keys.map((k) => sql`${k}`),
    sql`, `,
  )}]::text[]`
}

export type BrainGraphMapNode = { id: string; kind: string; label: string; member: boolean; mentions: number; modules: string[] }
export type BrainGraphMapLink = { source: string; target: string; weight: number; verb: string | null }
export type BrainGraphMap = { nodes: BrainGraphMapNode[]; links: BrainGraphMapLink[]; totalEntities: number }

export const GRAPH_MAP_MAX_NODES = 300
const GRAPH_MAP_MAX_LINKS = 1200

/**
 * The most mentioned entities the reader can see mentioned, with the modules that mention them, and
 * the links between them: observed activity (actor → object, its verb) and co-mentions (two entities
 * in one item, weighted by how many items). Only what the reader may read counts.
 */
export async function brainGraphMap(db: AppDatabase, reader: BrainReader, limit = GRAPH_MAP_MAX_NODES): Promise<BrainGraphMap> {
  const max = Math.max(1, Math.min(limit, GRAPH_MAP_MAX_NODES))
  const nodes = rows<BrainGraphMapNode & { member_user_id: string | null }>(
    await db.execute(sql`
      SELECT e.id, e.kind, e.label, e.member_user_id, count(*)::int AS mentions,
             array_agg(DISTINCT c.source_module ORDER BY c.source_module) AS modules
      FROM brain_content_entity ce
      JOIN brain_entity e ON e.id = ce.entity_id AND e.merged_into IS NULL
      JOIN brain_content c ON c.id = ce.content_id
      WHERE ${readable('ce.access_keys', reader)}
      GROUP BY e.id
      ORDER BY mentions DESC, e.label
      LIMIT ${max}`),
  ).map((n) => ({ id: n.id, kind: n.kind, label: n.label, member: n.member_user_id !== null, mentions: n.mentions, modules: n.modules }))
  const [{ total }] = rows<{ total: number }>(
    await db.execute(sql`
      SELECT count(DISTINCT ce.entity_id)::int AS total FROM brain_content_entity ce
      JOIN brain_entity e ON e.id = ce.entity_id AND e.merged_into IS NULL
      WHERE ${readable('ce.access_keys', reader)}`),
  )
  if (nodes.length === 0) return { nodes, links: [], totalEntities: total }
  const ids = sql`ARRAY[${sql.join(
    nodes.map((n) => sql`${n.id}`),
    sql`, `,
  )}]::uuid[]`
  const [activity, together] = await Promise.all([
    db.execute(sql`
      SELECT actor_entity_id AS source, object_entity_id AS target, verb, count(*)::int AS weight
      FROM brain_activity
      WHERE ${readable('access_keys', reader)} AND actor_entity_id = ANY(${ids}) AND object_entity_id = ANY(${ids})
      GROUP BY 1, 2, 3 ORDER BY weight DESC LIMIT ${GRAPH_MAP_MAX_LINKS}`),
    db.execute(sql`
      SELECT a.entity_id AS source, b.entity_id AS target, count(*)::int AS weight
      FROM brain_content_entity a
      JOIN brain_content_entity b ON b.content_id = a.content_id AND a.entity_id < b.entity_id
      WHERE ${readable('a.access_keys', reader)} AND a.entity_id = ANY(${ids}) AND b.entity_id = ANY(${ids})
      GROUP BY 1, 2 ORDER BY weight DESC LIMIT ${GRAPH_MAP_MAX_LINKS}`),
  ])
  const links: BrainGraphMapLink[] = [
    ...rows<{ source: string; target: string; verb: string; weight: number }>(activity).map((l) => ({ ...l, verb: l.verb })),
    ...rows<{ source: string; target: string; weight: number }>(together).map((l) => ({ ...l, verb: null })),
  ]
  return { nodes, links, totalEntities: total }
}

export type BrainEmbeddingPoint = {
  id: string
  layer: 'content' | 'wiki' | 'entity'
  /** content: the reporting module; wiki: 'wiki'; entity: 'graph'. */
  module: string
  kind: string
  label: string
  href: string | null
  x: number
  y: number
}
export type BrainEmbeddingMap = { points: BrainEmbeddingPoint[]; totals: Record<BrainEmbeddingPoint['layer'], number>; method: 'umap' | 'fallback' }

export const EMBEDDING_MAP_LIMITS = { content: 500, wiki: 200, entity: 150 } as const

type Vectored = Omit<BrainEmbeddingPoint, 'x' | 'y'> & { vector: number[] }

const parseVector = (text: string): number[] => {
  const v = JSON.parse(text) as unknown
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'number')) throw new Error('brain embedding map: a vector is not a number list')
  return v as number[]
}

/** What the map would show, cheaply: its cache key (counts and last changes per layer, per reader). */
async function embeddingRevision(db: AppDatabase, reader: BrainReader): Promise<string> {
  const [r] = rows<Record<string, string | number | null>>(
    await db.execute(sql`
      SELECT (SELECT count(*) FROM brain_content WHERE ${readable('access_keys', reader)})::int AS c,
             (SELECT max(updated_at)::text FROM brain_content WHERE ${readable('access_keys', reader)}) AS cu,
             (SELECT count(*) FROM brain_wiki_page_embedding)::int AS w,
             (SELECT max(embedded_at)::text FROM brain_wiki_page_embedding) AS wu,
             (SELECT count(*) FROM brain_entity WHERE embedding IS NOT NULL AND merged_into IS NULL)::int AS e,
             (SELECT max(updated_at)::text FROM brain_entity) AS eu`),
  )
  return `${brainReaderKeys(reader).join(',')}|${Object.values(r ?? {}).join('|')}`
}

const cache = new Map<string, BrainEmbeddingMap>()
const CACHE_ENTRIES = 8

/**
 * The newest items the reader may read, the wiki's pages and the most mentioned entities, by their
 * vectors laid out in 2D (UMAP, seeded so the same vectors land in the same place). Near means
 * similar in meaning; each point says where it comes from. Cached per reader until anything changes.
 */
export async function brainEmbeddingMap(db: AppDatabase, reader: BrainReader): Promise<BrainEmbeddingMap> {
  const revision = await embeddingRevision(db, reader)
  const hit = cache.get(revision)
  if (hit) return hit

  const [content, wiki, entities] = await Promise.all([
    db.execute(sql`
      SELECT c.id, c.source_module, c.source_kind, c.source_id, c.ref, i.title, c.embedding::text AS vector
      FROM brain_content c JOIN brain_item i ON i.id = c.item_id
      WHERE ${readable('c.access_keys', reader)}
      ORDER BY c.occurred_at DESC LIMIT ${EMBEDDING_MAP_LIMITS.content}`),
    db.execute(sql`
      SELECT p.id, p.slug, p.kind, p.title, e.embedding::text AS vector
      FROM brain_wiki_page p JOIN brain_wiki_page_embedding e ON e.page_id = p.id
      WHERE p.deleted_at IS NULL ORDER BY p.updated_at DESC LIMIT ${EMBEDDING_MAP_LIMITS.wiki}`),
    db.execute(sql`
      SELECT e.id, e.kind, e.label, e.embedding::text AS vector
      FROM brain_entity e
      WHERE e.embedding IS NOT NULL AND e.merged_into IS NULL
      ORDER BY (SELECT count(*) FROM brain_content_entity ce WHERE ce.entity_id = e.id AND ${readable('ce.access_keys', reader)}) DESC, e.label
      LIMIT ${EMBEDDING_MAP_LIMITS.entity}`),
  ])

  const items: Vectored[] = []
  for (const c of rows<{ id: string; source_module: string; source_kind: string; source_id: string; ref: string; title: string; vector: string }>(content)) {
    const key = { sourceModule: c.source_module, sourceKind: c.source_kind, sourceId: c.source_id }
    items.push({ id: c.id, layer: 'content', module: c.source_module, kind: c.source_kind, label: await openBrainValue(db, key, 'title', c.title), href: c.ref, vector: parseVector(c.vector) })
  }
  for (const w of rows<{ id: string; slug: string; kind: string; title: string; vector: string }>(wiki))
    items.push({ id: w.id, layer: 'wiki', module: 'wiki', kind: w.kind, label: w.title, href: null, vector: parseVector(w.vector) })
  for (const e of rows<{ id: string; kind: string; label: string; vector: string }>(entities))
    items.push({ id: e.id, layer: 'entity', module: 'graph', kind: e.kind, label: e.label, href: null, vector: parseVector(e.vector) })

  const { coords, method } = await project2d(items.map((i) => i.vector))
  const map: BrainEmbeddingMap = {
    points: items.map(({ vector: _v, ...p }, i) => ({ ...p, x: coords[i]![0]!, y: coords[i]![1]! })),
    totals: {
      content: items.filter((i) => i.layer === 'content').length,
      wiki: items.filter((i) => i.layer === 'wiki').length,
      entity: items.filter((i) => i.layer === 'entity').length,
    },
    method,
  }
  if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
  cache.set(revision, map)
  return map
}

/** A small seeded PRNG (mulberry32): the same vectors get the same layout on every load. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Vectors → 2D in [-1, 1] (UMAP; a circle when there are too few points for it). */
export async function project2d(vectors: number[][]): Promise<{ coords: number[][]; method: 'umap' | 'fallback' }> {
  const { canRunUmap, computeUmapNeighbors, l2NormalizeEmbeddings } = await import('$lib/server/embeddings/embedding-projection')
  if (vectors.length === 0) return { coords: [], method: 'fallback' }
  const nNeighbors = computeUmapNeighbors(vectors.length)
  let coords: number[][]
  let method: 'umap' | 'fallback'
  if (canRunUmap(vectors.length, nNeighbors)) {
    const { UMAP } = await import('umap-js')
    const umap = new UMAP({ nNeighbors, nComponents: 2, nEpochs: vectors.length > 200 ? 300 : 500, minDist: 0.1, spread: 1, random: seeded(42) })
    coords = umap.fit(l2NormalizeEmbeddings(vectors.map((embedding) => ({ embedding }))))
    method = 'umap'
  } else {
    coords = vectors.map((_, i) => [Math.cos((2 * Math.PI * i) / vectors.length), Math.sin((2 * Math.PI * i) / vectors.length)])
    method = 'fallback'
  }
  let cx = 0
  let cy = 0
  for (const [x, y] of coords) {
    cx += x!
    cy += y!
  }
  cx /= coords.length
  cy /= coords.length
  let max = 0
  for (const [x, y] of coords) max = Math.max(max, Math.abs(x! - cx), Math.abs(y! - cy))
  const s = max > 0 ? 1 / max : 1
  return { coords: coords.map(([x, y]) => [(x! - cx) * s, (y! - cy) * s]), method }
}
