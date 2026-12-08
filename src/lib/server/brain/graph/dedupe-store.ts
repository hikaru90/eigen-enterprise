import type { DedupeAnswer, DedupeCandidate, DedupeEntity, DedupePair, DedupeStore } from './dedupe'
import type { BrainEntityKind } from './kinds'
import type { IdPair, NamedEntity, NamedKind } from './name-match'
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
/** Observed activity lines the question carries, per entity and between the two. */
const FACTS = 8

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

/** The pairs as a table `f(a, b)`. */
const idPairs = (pairs: IdPair[]) =>
  sql`jsonb_to_recordset(${JSON.stringify(pairs)}::text::jsonb) AS f(a uuid, b uuid)`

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
  type Found = { kind: NamedKind; distance: number; a_id: string; b_id: string }
  const withEntities = async (found: Found[]): Promise<DedupeCandidate[]> => {
    if (found.length === 0) return []
    const ids = [...new Set(found.flatMap((f) => [f.a_id, f.b_id]))]
    const byId = new Map((await liveEntities(ids)).map((e) => [e.id, e]))
    return found.map((f) => ({
      kind: f.kind,
      a: byId.get(f.a_id)!,
      b: byId.get(f.b_id)!,
      distance: Number(f.distance),
    }))
  }
  /** Distinct observed activity ("Ann works_at Acme"), newest first. */
  const facts = async (where: ReturnType<typeof sql>): Promise<string[]> =>
    rows<{ fact: string }>(
      await db.execute(sql`
        SELECT o.label || ' ' || x.verb || ' ' || t.label AS fact
        FROM brain_activity x
        JOIN brain_entity o ON o.id = x.actor_entity_id JOIN brain_entity t ON t.id = x.object_entity_id
        WHERE ${where} GROUP BY 1 ORDER BY max(x.at) DESC, 1 LIMIT ${FACTS}`),
    ).map((r) => r.fact)
  const factsOf = (id: string) =>
    facts(sql`(x.actor_entity_id = ${id}::uuid OR x.object_entity_id = ${id}::uuid)`)
  return {
    names: async (kinds) =>
      rows<NamedEntity>(
        await db.execute(sql`
          SELECT id, kind, label, member_user_id IS NOT NULL AS member FROM brain_entity
          WHERE merged_into IS NULL AND embedding IS NOT NULL
            AND kind IN (${sql.join(
              kinds.map((k) => sql`${k}`),
              sql`, `,
            )})
          ORDER BY id`),
      ),
    candidates: async (byName, translationDistance, limit) =>
      withEntities(
        rows<Found>(
          await db.execute(sql`
            WITH found AS (
              SELECT a, b FROM ${idPairs(byName)}
              UNION
              SELECT a.id, n.id FROM brain_entity a
              CROSS JOIN LATERAL (
                SELECT b.id, b.embedding FROM brain_entity b
                WHERE b.kind = a.kind AND b.id <> a.id AND b.merged_into IS NULL AND b.embedding IS NOT NULL
                ORDER BY b.embedding <=> a.embedding LIMIT ${NEIGHBOURS}) n
              WHERE a.kind = 'organisation' AND a.merged_into IS NULL AND a.embedding IS NOT NULL
                AND a.id < n.id AND (a.embedding <=> n.embedding) <= ${translationDistance})
            SELECT a.kind, a.id AS a_id, b.id AS b_id, (a.embedding <=> b.embedding)::real AS distance
            FROM found f JOIN brain_entity a ON a.id = f.a JOIN brain_entity b ON b.id = f.b
            WHERE a.merged_into IS NULL AND b.merged_into IS NULL
              AND NOT (a.member_user_id IS NOT NULL AND b.member_user_id IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM brain_dedupe_pair p WHERE p.entity_a = a.id AND p.entity_b = b.id)
            ORDER BY distance, a.id, b.id
            LIMIT ${limit}`),
        ),
      ),
    forget: async (byName, translationDistance) =>
      rows<{ id: string }>(
        await db.execute(sql`
          DELETE FROM brain_dedupe_pair p
          WHERE p.status = 'waiting'
            AND NOT (p.kind = 'organisation' AND p.distance <= ${translationDistance})
            AND NOT EXISTS (SELECT 1 FROM ${idPairs(byName)} WHERE f.a = p.entity_a AND f.b = p.entity_b)
          RETURNING p.id`),
      ).length,
    reconsider: async (limit) =>
      withEntities(
        rows<Found>(
          await db.execute(sql`
            SELECT p.kind, p.entity_a AS a_id, p.entity_b AS b_id, p.distance
            FROM brain_dedupe_pair p
            JOIN brain_entity a ON a.id = p.entity_a JOIN brain_entity b ON b.id = p.entity_b
            CROSS JOIN LATERAL (
              SELECT (SELECT count(*) FROM brain_entity_alias n WHERE n.entity_id IN (a.id, b.id)) AS names,
                     LEAST((SELECT count(*) FROM brain_content_entity m WHERE m.entity_id = a.id),
                           (SELECT count(*) FROM brain_content_entity m WHERE m.entity_id = b.id)) AS mentions) now_
            WHERE p.status = 'waiting' AND a.merged_into IS NULL AND b.merged_into IS NULL
              AND NOT (a.member_user_id IS NOT NULL AND b.member_user_id IS NOT NULL)
              AND (p.names_seen IS NULL OR p.mentions_seen IS NULL OR now_.names <> p.names_seen
                   OR now_.mentions >= 2 * GREATEST(p.mentions_seen, 1))
            ORDER BY p.updated_at, p.id
            LIMIT ${limit}`),
        ),
      ),
    evidence: async (aId, bId) => {
      const [a, b, between, together] = await Promise.all([
        factsOf(aId),
        factsOf(bId),
        facts(sql`((x.actor_entity_id = ${aId}::uuid AND x.object_entity_id = ${bId}::uuid)
                OR (x.actor_entity_id = ${bId}::uuid AND x.object_entity_id = ${aId}::uuid))`),
        db.execute(sql`
          SELECT count(*)::int AS n FROM brain_content_entity x
          JOIN brain_content_entity y ON y.content_id = x.content_id
          WHERE x.entity_id = ${aId}::uuid AND y.entity_id = ${bId}::uuid`),
      ])
      return { a, b, between, namedTogether: Number(rows<{ n: number }>(together)[0]!.n) }
    },
    answered: async () => {
      const found = rows<PairRow & { human_choice: string; answered_by: string | null }>(
        await db.execute(sql`
          SELECT p.id, p.entity_a, p.entity_b, a.label AS a_label, b.label AS b_label, p.kind, p.distance, p.status,
                 p.decision_id, p.decided_by, p.merged_into, p.updated_at, d.human_choice,
                 coalesce(d.labelled_by, d.ask_user_id) AS answered_by
          FROM brain_dedupe_pair p
          JOIN brain_entity a ON a.id = p.entity_a JOIN brain_entity b ON b.id = p.entity_b
          JOIN decision_log d ON d.id::text = p.decision_id
          WHERE p.status = 'waiting' AND d.outcome = 'pending' AND d.human_choice IS NOT NULL
          ORDER BY d.labelled_at, p.id`),
      )
      return found.map((r) => {
        if (r.human_choice !== 'same' && r.human_choice !== 'different')
          throw new Error(
            `The dedupe question ${r.decision_id} has an answer outside its set: ${r.human_choice}`,
          )
        const answer: DedupeAnswer = { choice: r.human_choice, by: r.answered_by ?? 'unknown' }
        return { pair: pairOf(r), answer }
      })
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
            namesSeen: row.namesSeen,
            mentionsSeen: row.mentionsSeen,
            updatedAt: values.updatedAt,
          },
        })
    },
    pairs: async (status, limit) =>
      rows<PairRow>(
        await pairSelect(
          status === null
            ? sql`true`
            : status === 'waiting'
              ? sql`p.status = 'waiting' AND a.merged_into IS NULL AND b.merged_into IS NULL`
              : sql`p.status = ${status}`,
          limit,
        ),
      ).map(pairOf),
    pair: async (id) =>
      rows<PairRow>(await pairSelect(sql`p.id = ${id}`, 1)).map(pairOf)[0] ?? null,
    counts: async () => {
      const got = rows<{ status: BrainDedupeStatus; n: number }>(
        await db.execute(sql`
          SELECT p.status, count(*)::int AS n
          FROM brain_dedupe_pair p JOIN brain_entity a ON a.id = p.entity_a JOIN brain_entity b ON b.id = p.entity_b
          WHERE p.status <> 'waiting' OR (a.merged_into IS NULL AND b.merged_into IS NULL)
          GROUP BY p.status`),
      )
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
