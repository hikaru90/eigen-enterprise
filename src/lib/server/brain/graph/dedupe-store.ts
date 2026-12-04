import type { DedupeCandidate, DedupeEntity, DedupePair, DedupeStore } from './dedupe'
import type { BrainEntityKind } from './kinds'
import { sql } from 'drizzle-orm'
import {
  BRAIN_DEDUPE_STATUSES,
  brainDedupePair,
  type BrainDedupeStatus,
} from '$lib/server/db/company-graph.schema'
import type { AppDatabase } from '$lib/server/db/context'

/** The dedupe's Postgres side, on the brain's admin handle (brain_dedupe_pair has no member policy). */

/** Nearest live neighbours looked at per entity (the HNSW index orders them). */
const NEIGHBOURS = 4

type EntityRow = {
  id: string
  label: string
  member_user_id: string | null
  mentions: number
  created_at: Date | string
  aliases: string[] | null
}

const entityOf = (r: EntityRow): DedupeEntity => ({
  id: r.id,
  label: r.label,
  aliases: r.aliases ?? [],
  memberUserId: r.member_user_id,
  mentions: Number(r.mentions),
  createdAt: new Date(r.created_at),
})

const ENTITY_FIELDS = (alias: string) =>
  sql.raw(`
  ${alias}.id, ${alias}.label, ${alias}.member_user_id, ${alias}.created_at,
  (SELECT count(*)::int FROM brain_content_entity m WHERE m.entity_id = ${alias}.id) AS mentions,
  (SELECT array_agg(al.label ORDER BY al.created_at) FROM brain_entity_alias al WHERE al.entity_id = ${alias}.id) AS aliases`)

const rows = <T>(r: unknown) => r as unknown as T[]

export function pgDedupeStore(db: AppDatabase): DedupeStore {
  const pairSelect = (where: ReturnType<typeof sql>, limit: number) =>
    db.execute(sql`
      SELECT p.id, p.entity_a, p.entity_b, a.label AS a_label, b.label AS b_label, p.kind, p.distance, p.status,
             p.decision_id, p.decided_by, p.merged_into, p.updated_at
      FROM brain_dedupe_pair p JOIN brain_entity a ON a.id = p.entity_a JOIN brain_entity b ON b.id = p.entity_b
      WHERE ${where} ORDER BY p.updated_at DESC LIMIT ${limit}`)
  type PairRow = {
    id: string
    entity_a: string
    entity_b: string
    a_label: string
    b_label: string
    kind: BrainEntityKind
    distance: number
    status: BrainDedupeStatus
    decision_id: string | null
    decided_by: string | null
    merged_into: string | null
    updated_at: Date | string
  }
  const pairOf = (r: PairRow): DedupePair => ({
    id: r.id,
    entityA: r.entity_a,
    entityB: r.entity_b,
    aLabel: r.a_label,
    bLabel: r.b_label,
    kind: r.kind,
    distance: Number(r.distance),
    status: r.status,
    decisionId: r.decision_id,
    decidedBy: r.decided_by,
    mergedInto: r.merged_into,
    updatedAt: new Date(r.updated_at),
  })
  return {
    candidates: async (kinds, maxDistance, limit) => {
      const found = rows<{ kind: BrainEntityKind; distance: number; a_id: string; b_id: string }>(
        await db.execute(sql`
          SELECT a.kind, a.id AS a_id, n.id AS b_id, (a.embedding <=> n.embedding)::real AS distance
          FROM brain_entity a
          CROSS JOIN LATERAL (
            SELECT b.id, b.embedding FROM brain_entity b
            WHERE b.kind = a.kind AND b.id <> a.id AND b.merged_into IS NULL AND b.embedding IS NOT NULL
              AND NOT (a.member_user_id IS NOT NULL AND b.member_user_id IS NOT NULL)
            ORDER BY b.embedding <=> a.embedding LIMIT ${NEIGHBOURS}) n
          WHERE a.kind IN (${sql.join(
            kinds.map((k) => sql`${k}`),
            sql`, `,
          )})
            AND a.merged_into IS NULL AND a.embedding IS NOT NULL
            AND a.id < n.id
            AND (a.embedding <=> n.embedding) <= ${maxDistance}
            AND NOT EXISTS (SELECT 1 FROM brain_dedupe_pair p WHERE p.entity_a = a.id AND p.entity_b = n.id)
          ORDER BY distance, a.id, n.id
          LIMIT ${limit}`),
      )
      if (found.length === 0) return []
      const ids = [...new Set(found.flatMap((f) => [f.a_id, f.b_id]))]
      const byId = new Map((await liveEntities(ids)).map((e) => [e.id, e]))
      return found.map((f): DedupeCandidate => ({
        kind: f.kind,
        a: byId.get(f.a_id)!,
        b: byId.get(f.b_id)!,
        distance: Number(f.distance),
      }))
    },
    record: async (row) => {
      const values = { ...row, updatedAt: new Date() }
      await db
        .insert(brainDedupePair)
        .values(values)
        .onConflictDoUpdate({
          target: [brainDedupePair.entityA, brainDedupePair.entityB],
          set: {
            status: row.status,
            decisionId: row.decisionId,
            decidedBy: row.decidedBy,
            mergedInto: row.mergedInto,
            updatedAt: values.updatedAt,
          },
        })
    },
    pairs: async (status, limit) =>
      rows<PairRow>(await pairSelect(status ? sql`p.status = ${status}` : sql`true`, limit)).map(
        pairOf,
      ),
    pair: async (id) =>
      rows<PairRow>(await pairSelect(sql`p.id = ${id}`, 1)).map(pairOf)[0] ?? null,
    counts: async () => {
      const got = await db
        .select({ status: brainDedupePair.status, n: sql<number>`count(*)::int` })
        .from(brainDedupePair)
        .groupBy(brainDedupePair.status)
      const out = Object.fromEntries(BRAIN_DEDUPE_STATUSES.map((s) => [s, 0])) as Record<
        BrainDedupeStatus,
        number
      >
      for (const g of got) out[g.status] = Number(g.n)
      return out
    },
    liveEntities: (ids) => liveEntities(ids),
  }

  async function liveEntities(ids: string[]): Promise<DedupeEntity[]> {
    if (ids.length === 0) return []
    return rows<EntityRow>(
      await db.execute(
        sql`SELECT ${ENTITY_FIELDS('e')} FROM brain_entity e WHERE e.id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}) AND e.merged_into IS NULL`,
      ),
    ).map(entityOf)
  }
}
