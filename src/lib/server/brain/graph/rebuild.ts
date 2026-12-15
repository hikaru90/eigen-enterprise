import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { renderCypherQuery } from '$lib/server/graph/age-cypher'
import { ageProjection, dbCypherRunner, type ContentProjection, type CypherRunner, type GraphProjection } from './age'

/**
 * Rebuilds the `company_brain` AGE projection from its source of truth, the Postgres tables
 * (brain_content, brain_content_entity → brain_entity, brain_activity). The projection's graph ids
 * belong to the database that made them, so a company export leaves the graph out
 * (export/company/rules.ts) and the import rebuilds it as its last step; `brain.graph_rebuild` runs
 * the same rebuild as an admin repair.
 *
 * Idempotent: the graph is emptied, then every content is projected through the compiler's own
 * statements (age.ts upsertContent), in content id order. A content the compiler projects while the
 * rebuild runs is projected again from the same rows, so the result is the same either way.
 */

export type GraphRebuildSource = {
  /** Empties the graph (every vertex and edge). */
  clear(): Promise<void>
  /** Up to `limit` contents with an id after `after` (null = from the start), in id order. */
  contents(after: string | null, limit: number): Promise<ContentProjection[]>
}

export type GraphRebuildResult = { contents: number; entities: number }

export const GRAPH_REBUILD_BATCH = 200

export async function rebuildGraphProjection(
  source: GraphRebuildSource,
  projection: Pick<GraphProjection, 'upsertContent'>,
  batch = GRAPH_REBUILD_BATCH,
): Promise<GraphRebuildResult> {
  await source.clear()
  const entities = new Set<string>()
  let contents = 0
  let after: string | null = null
  for (;;) {
    const page = await source.contents(after, batch)
    for (const c of page) {
      await projection.upsertContent(c)
      for (const e of c.entities) entities.add(e.id)
      contents += 1
    }
    if (page.length < batch) break
    after = page[page.length - 1].contentId
  }
  return { contents, entities: entities.size }
}

type ContentRow = { id: string; item_id: string; access_keys: string[]; entities: ContentProjection['entities']; activity: ContentProjection['activity'] }

/** The rebuild's source on `db` (an admin handle: the graph spans every audience). */
export function pgGraphRebuildSource(db: AppDatabase, run: CypherRunner = dbCypherRunner(db)): GraphRebuildSource {
  return {
    clear: async () => {
      await run(renderCypherQuery('MATCH (n) DETACH DELETE n RETURN 1', {}), 'ok agtype')
    },
    contents: async (after, limit) => {
      const rows = (await db.execute(sql`
        SELECT c.id::text AS id, c.item_id::text AS item_id, c.access_keys,
          COALESCE((SELECT json_agg(json_build_object('id', e.id::text, 'kind', e.kind, 'label', e.label) ORDER BY e.id)
            FROM brain_content_entity ce JOIN brain_entity e ON e.id = ce.entity_id WHERE ce.content_id = c.id), '[]'::json) AS entities,
          COALESCE((SELECT json_agg(json_build_object('actorEntityId', a.actor_entity_id::text, 'verb', a.verb, 'objectEntityId', a.object_entity_id::text) ORDER BY a.id)
            FROM brain_activity a WHERE a.content_id = c.id), '[]'::json) AS activity
        FROM brain_content c
        WHERE ${after}::uuid IS NULL OR c.id > ${after}::uuid
        ORDER BY c.id
        LIMIT ${limit}`)) as unknown as ContentRow[]
      return rows.map((r) => ({ contentId: r.id, itemId: r.item_id, accessKeys: r.access_keys, entities: r.entities, activity: r.activity }))
    },
  }
}

/** The live rebuild on `db` (the brain's admin handle, or the import's admin pool). */
export async function rebuildCompanyBrainGraph(db: AppDatabase): Promise<GraphRebuildResult> {
  const run = dbCypherRunner(db)
  return rebuildGraphProjection(pgGraphRebuildSource(db, run), ageProjection(run))
}
