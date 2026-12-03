import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { renderCypherQuery, wrapAgeCypherDollarQuote } from '$lib/server/graph/age-cypher'

/**
 * The company graph's AGE projection (plan/phase-brain-wiki.md W2 step 6, Appendix A): its own graph
 * `company_brain` (created by migration 0228), a projection of the Postgres tables — never the
 * source of truth, and retrieval never depends on a live traversal (search.ts reads Postgres).
 *
 *   (:Content {id, item_id, access_keys}) -[:MENTIONS {access_keys}]-> (:Entity {id, kind, label})
 *   (:Entity) -[:ACTIVITY {verb, content_id, access_keys}]-> (:Entity)
 *   (:Entity) -[:ENTITY_RELATES {content_id, access_keys}]-> (:Entity)   co-mentioned in one content
 *
 * Every edge carries the access keys of the content it came from. A read must go through
 * `runCompanyBrainRead`, whose guard requires `$reader_keys` in the query and in the params.
 * Only the compiler writes (admin handle).
 */

export const COMPANY_BRAIN_GRAPH = 'company_brain'

export type CypherRunner = (cypher: string, columns: string) => Promise<Array<Record<string, unknown>>>

export function dbCypherRunner(db: AppDatabase): CypherRunner {
  return async (cypher, columns) => {
    const raw = await db.execute(
      sql.raw(`SELECT * FROM ag_catalog.cypher('${COMPANY_BRAIN_GRAPH}', ${wrapAgeCypherDollarQuote(cypher)}) AS (${columns.replace(/\bagtype\b/g, 'ag_catalog.agtype')})`),
    )
    return raw as unknown as Array<Record<string, unknown>>
  }
}

/** The read guard: the query filters on `$reader_keys` and the params carry exactly the reader's keys. */
export function assertReaderScopedCypher(query: string, params: Record<string, unknown>, readerKeys: string[]): void {
  if (readerKeys.length === 0) throw new Error('A company-graph Cypher read needs the reader’s keys.')
  if (!query.includes('$reader_keys')) throw new Error('A company-graph Cypher read must filter on $reader_keys.')
  const given = params.reader_keys
  if (!Array.isArray(given) || given.length !== readerKeys.length || given.some((k, i) => k !== readerKeys[i])) {
    throw new Error('A company-graph Cypher read: params.reader_keys must be the reader’s keys.')
  }
}

export async function runCompanyBrainRead(
  run: CypherRunner,
  readerKeys: string[],
  query: string,
  params: Record<string, unknown>,
  columns: string,
): Promise<Array<Record<string, unknown>>> {
  assertReaderScopedCypher(query, params, readerKeys)
  return run(renderCypherQuery(query, params), columns)
}

export type ContentProjection = {
  contentId: string
  itemId: string
  accessKeys: string[]
  entities: Array<{ id: string; kind: string; label: string }>
  activity: Array<{ actorEntityId: string; verb: string; objectEntityId: string }>
}

export type GraphProjection = {
  upsertContent(p: ContentProjection): Promise<void>
  removeContent(contentId: string): Promise<void>
  mergeEntity(fromId: string, intoId: string): Promise<void>
}

/** The Cypher statements one content projection runs, in order (pure: specs pin them). */
export function contentProjectionStatements(p: ContentProjection): string[] {
  const out: string[] = [
    renderCypherQuery('MATCH (c:Content {id: $id}) DETACH DELETE c RETURN 1', { id: p.contentId }),
    renderCypherQuery('MATCH ()-[r]->() WHERE r.content_id = $id DELETE r RETURN 1', { id: p.contentId }),
    renderCypherQuery('CREATE (c:Content {id: $id, item_id: $item_id, access_keys: $keys}) RETURN 1', { id: p.contentId, item_id: p.itemId, keys: p.accessKeys }),
  ]
  for (const e of p.entities) {
    out.push(
      renderCypherQuery(
        'MERGE (e:Entity {id: $eid}) SET e.kind = $kind, e.label = $label WITH e MATCH (c:Content {id: $cid}) CREATE (c)-[:MENTIONS {content_id: $cid, access_keys: $keys}]->(e) RETURN 1',
        { eid: e.id, kind: e.kind, label: e.label, cid: p.contentId, keys: p.accessKeys },
      ),
    )
  }
  const ids = p.entities.map((e) => e.id)
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      out.push(
        renderCypherQuery('MATCH (a:Entity {id: $a}), (b:Entity {id: $b}) CREATE (a)-[:ENTITY_RELATES {content_id: $cid, access_keys: $keys}]->(b) RETURN 1', {
          a: ids[i],
          b: ids[j],
          cid: p.contentId,
          keys: p.accessKeys,
        }),
      )
    }
  }
  for (const a of p.activity) {
    out.push(
      renderCypherQuery('MATCH (a:Entity {id: $a}), (b:Entity {id: $b}) CREATE (a)-[:ACTIVITY {verb: $verb, content_id: $cid, access_keys: $keys}]->(b) RETURN 1', {
        a: a.actorEntityId,
        b: a.objectEntityId,
        verb: a.verb,
        cid: p.contentId,
        keys: p.accessKeys,
      }),
    )
  }
  return out
}

/** Pairs of co-mentioned entities grow quadratically: the projection caps them (search never reads them). */
export const MAX_PROJECTED_ENTITIES = 12

export function ageProjection(run: CypherRunner): GraphProjection {
  return {
    upsertContent: async (p) => {
      for (const stmt of contentProjectionStatements({ ...p, entities: p.entities.slice(0, MAX_PROJECTED_ENTITIES) })) await run(stmt, 'ok agtype')
    },
    removeContent: async (contentId) => {
      await run(renderCypherQuery('MATCH ()-[r]->() WHERE r.content_id = $id DELETE r RETURN 1', { id: contentId }), 'ok agtype')
      await run(renderCypherQuery('MATCH (c:Content {id: $id}) DETACH DELETE c RETURN 1', { id: contentId }), 'ok agtype')
    },
    mergeEntity: async (fromId, intoId) => {
      // Edges are rebuilt from Postgres on the next compile of each content; the merged vertex goes now.
      await run(renderCypherQuery('MATCH (e:Entity {id: $id}) DETACH DELETE e RETURN 1', { id: fromId }), 'ok agtype')
      void intoId
    },
  }
}
