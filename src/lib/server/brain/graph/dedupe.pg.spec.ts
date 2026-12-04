import type { EntityDuplicateInput } from './dedupe-kind'
import type { BrainEntityKind } from './kinds'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportToBrain } from '$lib/server/brain/intake/port'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { runDedupePass, type DecideOutcome, type DedupeDeps } from './dedupe'
import { pgDedupeStore } from './dedupe-store'
import { mergeEntities, writeContent } from './store'
import { TEST_DIMS } from './testing'

/**
 * The background dedupe on the test database (round 6 X8): candidates by structure + vectors,
 * the pair log, and a full pass with the real store and the real merge (mergeEntities, as
 * mergeLive runs it). Runs on the superuser handle like production's brain admin pool
 * (brainIntakeDb: brain_dedupe_pair has RLS forced and no member policy). Every case runs in a
 * rolled-back transaction; Jev is a deterministic double keyed by label.
 */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

/** A unit vector on dimension `d`, tilted towards `d + 1` by `tilt` (cosine distance ≈ tilt²/2). */
function vec(d: number, tilt = 0): number[] {
  const v = new Array<number>(TEST_DIMS).fill(0)
  v[d] = 1
  v[d + 1] = tilt
  const n = Math.hypot(1, tilt)
  return v.map((x) => x / n)
}

describe.skipIf(!url)('brain dedupe (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `dd_anna_${tag}`
  const ben = `dd_ben_${tag}`
  // Each run uses its own corner of the vector space, away from anything else in the test DB.
  const base = 100 + Math.floor(Math.random() * 1200) // offsets used below stay ≤ 140, so d + 1 < TEST_DIMS

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    await expect(
      db.transaction(async (tx) => {
        const t = tx as unknown as AppDatabase
        for (const [id, name] of [
          [anna, 'Anna Berg'],
          [ben, 'Ben Okafor'],
        ]) {
          await t.execute(
            dsql`INSERT INTO "user" (id, name, email, email_verified) VALUES (${id}, ${name}, ${`${id}@test.invalid`}, true)`,
          )
        }
        await fn(t)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  async function entity(
    tx: AppDatabase,
    kind: BrainEntityKind,
    label: string,
    embedding: number[] | null,
    over: { member?: string; createdAt?: Date } = {},
  ): Promise<string> {
    const lit = embedding ? `[${embedding.join(',')}]` : null
    const r = (await tx.execute(dsql`
      INSERT INTO brain_entity (kind, canonical_key, label, embedding, member_user_id, created_at)
      VALUES (${kind}, ${`${label.toLowerCase()} ${tag}`}, ${label}, ${lit}::vector, ${over.member ?? null},
              ${(over.createdAt ?? new Date()).toISOString()}::timestamptz)
      RETURNING id`)) as unknown as Array<{ id: string }>
    return r[0]!.id
  }

  async function alias(tx: AppDatabase, entityId: string, kind: BrainEntityKind, label: string) {
    await tx.execute(dsql`
      INSERT INTO brain_entity_alias (entity_id, kind, alias_key, label)
      VALUES (${entityId}, ${kind}, ${`${label.toLowerCase()} ${tag}`}, ${label})`)
  }

  /** One company item in the graph mentioning `mentions`, with optional activity. */
  async function content(
    tx: AppDatabase,
    name: string,
    mentions: string[],
    activity: Array<{ actorEntityId: string; verb: 'leads'; objectEntityId: string }> = [],
  ): Promise<string> {
    const sourceId = `${name}_${tag}`
    await reportToBrain(
      {
        op: 'upsert',
        item: {
          sourceModule: 'memory',
          sourceKind: 'document',
          sourceId,
          version: 1,
          ownerUserId: anna,
          audience: { kind: 'company' },
          title: name,
          text: name,
          occurredAt: new Date('2026-12-01T10:00:00Z'),
          ref: `/m/memory/notes/${name}`,
        },
      },
      tx,
    )
    const [item] = (await tx.execute(
      dsql`SELECT id FROM brain_item WHERE source_id = ${sourceId}`,
    )) as unknown as Array<{ id: string }>
    return writeContent(tx, {
      itemId: item!.id,
      itemVersion: 1,
      sourceModule: 'memory',
      sourceKind: 'document',
      sourceId,
      ref: `/m/memory/notes/${name}`,
      ownerUserId: anna,
      audience: { kind: 'company' },
      sealedText: `sealed:${name}`,
      lexicalText: name,
      embedding: vec(base + 140),
      occurredAt: new Date('2026-12-01T10:00:00Z'),
      accessKeys: ['company'],
      mentions,
      activity,
    })
  }

  const ordered = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string]

  it('candidates: near same-kind live pairs once, a < b, never members, merged or recorded ones', async () => {
    await inRolledBackTx(async (tx) => {
      const store = pgDedupeStore(tx)
      const near1 = await entity(tx, 'person', 'Jon Smith', vec(base))
      const near2 = await entity(tx, 'person', 'Jonathan Smith', vec(base, 0.2))
      const far1 = await entity(tx, 'person', 'Far One', vec(base + 10))
      const far2 = await entity(tx, 'person', 'Far Two', vec(base + 10, 1.2))
      // Same vectors, different kinds: never a pair.
      const kindP = await entity(tx, 'person', 'Acme Person', vec(base + 20))
      const kindO = await entity(tx, 'organisation', 'Acme Org', vec(base + 20, 0.1))
      // Two members never pair.
      const memA = await entity(tx, 'person', 'Anna Berg', vec(base + 30), { member: anna })
      const memB = await entity(tx, 'person', 'Anna B.', vec(base + 30, 0.1), { member: ben })
      // A merged-away entity never appears.
      const live = await entity(tx, 'person', 'Live Lee', vec(base + 40))
      const gone = await entity(tx, 'person', 'Gone Lee', vec(base + 40, 0.1))
      await tx.execute(dsql`UPDATE brain_entity SET merged_into = ${live} WHERE id = ${gone}`)
      // A recorded pair is not returned again.
      const rec1 = await entity(tx, 'person', 'Rec One', vec(base + 50))
      const rec2 = await entity(tx, 'person', 'Rec Two', vec(base + 50, 0.1))
      const [ra, rb] = ordered(rec1, rec2)
      await store.record({
        entityA: ra,
        entityB: rb,
        kind: 'person',
        distance: 0.005,
        status: 'different',
        decisionId: 'd-rec',
        decidedBy: 'jev',
        mergedInto: null,
      })

      const mine = new Set([
        near1,
        near2,
        far1,
        far2,
        kindP,
        kindO,
        memA,
        memB,
        live,
        gone,
        rec1,
        rec2,
      ])
      const got = (await store.candidates(['person', 'organisation'], 0.25, 50)).filter(
        (c) => mine.has(c.a.id) || mine.has(c.b.id),
      )
      expect(got).toHaveLength(1)
      const [c] = got
      const [a, b] = ordered(near1, near2)
      expect(c!.a.id).toBe(a)
      expect(c!.b.id).toBe(b)
      expect(c!.a.id < c!.b.id).toBe(true)
      expect(c!.kind).toBe('person')
      expect(c!.distance).toBeGreaterThan(0)
      expect(c!.distance).toBeLessThanOrEqual(0.25)
      expect(c!.distance).toBeCloseTo(1 - 1 / Math.hypot(1, 0.2), 4)
      expect([c!.a.label, c!.b.label].sort()).toEqual(['Jon Smith', 'Jonathan Smith'])

      // A member and a non-member of one kind do pair (only two members never do).
      const memNear = await entity(tx, 'person', 'Anna Berg (ext)', vec(base + 30, 0.05))
      const withMember = (await store.candidates(['person'], 0.25, 50)).filter((x) =>
        [x.a.id, x.b.id].includes(memNear),
      )
      expect(withMember.length).toBeGreaterThan(0)
      expect(
        withMember.every(
          (x) => !([x.a.id, x.b.id].includes(memA) && [x.a.id, x.b.id].includes(memB)),
        ),
      ).toBe(true)

      // The limit is honoured.
      expect(await store.candidates(['person', 'organisation'], 0.25, 1)).toHaveLength(1)
    })
  })

  it('record upserts a pair; pairs, pair, counts and liveEntities read it back', async () => {
    await inRolledBackTx(async (tx) => {
      const store = pgDedupeStore(tx)
      const before = await store.counts()
      const x = await entity(tx, 'organisation', 'Kindred Labs', vec(base + 60), {
        createdAt: new Date('2026-01-01T00:00:00Z'),
      })
      const y = await entity(tx, 'organisation', 'Kindred Digital Labs', vec(base + 60, 0.1))
      const [a, b] = ordered(x, y)
      await alias(tx, x, 'organisation', 'Kindred')
      await alias(tx, x, 'organisation', 'KDL')
      const project = await entity(tx, 'project', 'Orion', vec(base + 70))
      await content(tx, 'note1', [x])
      await content(
        tx,
        'note2',
        [x, y],
        [{ actorEntityId: x, verb: 'leads', objectEntityId: project }],
      )

      await store.record({
        entityA: a,
        entityB: b,
        kind: 'organisation',
        distance: 0.004,
        status: 'waiting',
        decisionId: 'd-1',
        decidedBy: null,
        mergedInto: null,
      })
      const waiting = (await store.pairs('waiting', 50)).filter((p) => p.entityA === a)
      expect(waiting).toHaveLength(1)
      const p = waiting[0]!
      expect(p).toMatchObject({
        entityA: a,
        entityB: b,
        kind: 'organisation',
        status: 'waiting',
        decisionId: 'd-1',
        decidedBy: null,
        mergedInto: null,
      })
      expect(p.distance).toBeCloseTo(0.004, 5)
      expect([p.aLabel, p.bLabel].sort()).toEqual(['Kindred Digital Labs', 'Kindred Labs'])
      expect(await store.counts()).toEqual({ ...before, waiting: before.waiting + 1 })

      // Same pair again: the row is updated, not duplicated.
      await store.record({
        entityA: a,
        entityB: b,
        kind: 'organisation',
        distance: 0.004,
        status: 'merged',
        decisionId: 'd-1',
        decidedBy: anna,
        mergedInto: x,
      })
      const again = await store.pair(p.id)
      expect(again).toMatchObject({ id: p.id, status: 'merged', decidedBy: anna, mergedInto: x })
      expect(again!.updatedAt.getTime()).toBeGreaterThanOrEqual(p.updatedAt.getTime())
      expect((await store.pairs('waiting', 50)).filter((q) => q.entityA === a)).toHaveLength(0)
      expect((await store.pairs(null, 500)).filter((q) => q.entityA === a)).toHaveLength(1)
      expect(await store.counts()).toEqual({ ...before, merged: before.merged + 1 })
      expect(await store.pair('00000000-0000-0000-0000-000000000000')).toBeNull()

      const live = await store.liveEntities([x, y, project])
      const ex = live.find((e) => e.id === x)!
      expect(ex).toMatchObject({
        label: 'Kindred Labs',
        mentions: 2,
        memberUserId: null,
        aliases: ['Kindred', 'KDL'],
      })
      expect(ex.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z')
      expect(live.find((e) => e.id === y)).toMatchObject({ mentions: 1, aliases: [] })
      // A merged entity is not live.
      await tx.execute(dsql`UPDATE brain_entity SET merged_into = ${x} WHERE id = ${y}`)
      expect((await store.liveEntities([x, y])).map((e) => e.id)).toEqual([x])
      expect(await store.liveEntities([])).toEqual([])
    })
  })

  it('a pass merges the sure same, remembers the sure different, asks about the unsure, and asks nothing twice', async () => {
    await inRolledBackTx(async (tx) => {
      // Pair 1 (sure same): the loser has fewer mentions, and its own activity and alias.
      const keep = await entity(tx, 'person', 'Maria Lopez', vec(base + 100))
      const lose = await entity(tx, 'person', 'Maria López', vec(base + 100, 0.1))
      await alias(tx, lose, 'person', 'M. Lopez')
      const project = await entity(tx, 'project', 'Atlas', vec(base + 110))
      await content(tx, 'k1', [keep])
      await content(tx, 'k2', [keep])
      await content(
        tx,
        'l1',
        [lose, project],
        [{ actorEntityId: lose, verb: 'leads', objectEntityId: project }],
      )
      // Pair 2 (sure different).
      const d1 = await entity(tx, 'organisation', 'Northwind', vec(base + 120))
      const d2 = await entity(tx, 'organisation', 'Northwind Traders', vec(base + 120, 0.1))
      // Pair 3 (unsure → waiting).
      const u1 = await entity(tx, 'person', 'Sam Lee', vec(base + 130))
      const u2 = await entity(tx, 'person', 'Samuel Lee', vec(base + 130, 0.1))
      const mine = new Set([keep, lose, d1, d2, u1, u2])

      const asked: EntityDuplicateInput[] = []
      const verdicts: Record<string, { choice: 'same' | 'different'; confidence: number }> = {
        'Maria Lopez|Maria López': { choice: 'same', confidence: 0.95 },
        'Northwind|Northwind Traders': { choice: 'different', confidence: 0.95 },
        'Sam Lee|Samuel Lee': { choice: 'same', confidence: 0.4 },
      }
      // The decide() double: Jev's answer counts when it is sure (≥ 0.9), else the question is pending.
      const decide = async (input: EntityDuplicateInput): Promise<DecideOutcome> => {
        if (!mine.has(input.a.id) || !mine.has(input.b.id))
          throw new Error(`A pair outside this run was asked: ${input.a.label} / ${input.b.label}`)
        asked.push(input)
        const key = [input.a.label, input.b.label].sort().join('|')
        const v = verdicts[key]
        if (!v) throw new Error(`No verdict for ${key}`)
        const decisionId = `dec-${key}-${tag}`
        return v.confidence >= 0.9
          ? { outcome: 'decided', choice: v.choice, source: 'jev', decisionId }
          : { outcome: 'pending', decisionId }
      }
      let answers: Record<string, { choice: 'same' | 'different'; by: string }> = {}
      const merges: string[] = []
      const deps: DedupeDeps = {
        store: pgDedupeStore(tx),
        owner: async () => anna,
        decide,
        answerOf: async (decisionId) => answers[decisionId] ?? null,
        merge: async (from, into, decisionId) => {
          merges.push(decisionId)
          await mergeEntities(tx, from, into, { decisionIds: [decisionId] })
        },
      }

      const first = await runDedupePass(deps, 50)
      expect(first).toEqual({ looked: 3, merged: 1, different: 1, waiting: 1, settled: 0 })
      expect(asked).toHaveLength(3)
      expect(asked.every((i) => i.askUserId === anna)).toBe(true)

      // Pair 1 merged: the less mentioned one into the other; mentions, activity and aliases moved.
      const [loser] = (await tx.execute(
        dsql`SELECT merged_into FROM brain_entity WHERE id = ${lose}`,
      )) as unknown as Array<{ merged_into: string | null }>
      expect(loser!.merged_into).toBe(keep)
      const mentionsOf = async (id: string) =>
        (
          (await tx.execute(
            dsql`SELECT count(*)::int AS n FROM brain_content_entity WHERE entity_id = ${id}`,
          )) as unknown as Array<{ n: number }>
        )[0]!.n
      expect(await mentionsOf(lose)).toBe(0)
      expect(await mentionsOf(keep)).toBe(3)
      const acts = (await tx.execute(
        dsql`SELECT actor_entity_id FROM brain_activity WHERE object_entity_id = ${project}`,
      )) as unknown as Array<{ actor_entity_id: string }>
      expect(acts.map((r) => r.actor_entity_id)).toEqual([keep])
      const aliasOwners = (await tx.execute(
        dsql`SELECT label, entity_id FROM brain_entity_alias WHERE label IN ('M. Lopez', 'Maria López') AND entity_id IN (${keep}, ${lose})`,
      )) as unknown as Array<{ label: string; entity_id: string }>
      expect(aliasOwners.map((r) => r.label).sort()).toEqual(['M. Lopez', 'Maria López'])
      expect(aliasOwners.every((r) => r.entity_id === keep)).toBe(true)
      const [log] = (await tx.execute(
        dsql`SELECT method, entity_id, candidate_ids, decision_ids FROM brain_resolution_log WHERE method = 'merge' AND entity_id = ${keep}`,
      )) as unknown as Array<{
        method: string
        entity_id: string
        candidate_ids: string[]
        decision_ids: string[]
      }>
      expect(log).toMatchObject({
        candidate_ids: [lose],
        decision_ids: [`dec-Maria Lopez|Maria López-${tag}`],
      })

      const store = pgDedupeStore(tx)
      const all = (await store.pairs(null, 500)).filter((p) => mine.has(p.entityA))
      expect(all).toHaveLength(3)
      const byPair = (x: string, y: string) => {
        const [a, b] = ordered(x, y)
        return all.find((p) => p.entityA === a && p.entityB === b)!
      }
      expect(byPair(keep, lose)).toMatchObject({
        status: 'merged',
        mergedInto: keep,
        decidedBy: 'jev',
        decisionId: `dec-Maria Lopez|Maria López-${tag}`,
        kind: 'person',
      })
      expect(byPair(d1, d2)).toMatchObject({
        status: 'different',
        mergedInto: null,
        decidedBy: 'jev',
        decisionId: `dec-Northwind|Northwind Traders-${tag}`,
        kind: 'organisation',
      })
      const waiting = byPair(u1, u2)
      expect(waiting).toMatchObject({
        status: 'waiting',
        mergedInto: null,
        decidedBy: null,
        decisionId: `dec-Sam Lee|Samuel Lee-${tag}`,
      })
      expect(merges).toEqual([`dec-Maria Lopez|Maria López-${tag}`])

      // Second pass: nothing new is asked; the open question stays open.
      const second = await runDedupePass(deps, 50)
      expect(second).toEqual({ looked: 0, merged: 0, different: 0, waiting: 0, settled: 0 })
      expect(asked).toHaveLength(3)

      // The owner answers the waiting question: the next pass settles it with a merge.
      answers = { [waiting.decisionId!]: { choice: 'same', by: anna } }
      const third = await runDedupePass(deps, 50)
      expect(third).toEqual({ looked: 0, merged: 0, different: 0, waiting: 0, settled: 1 })
      expect(asked).toHaveLength(3)
      const settled = await store.pair(waiting.id)
      expect(settled).toMatchObject({ status: 'merged', decidedBy: anna })
      expect([u1, u2]).toContain(settled!.mergedInto)
      const loserU = settled!.mergedInto === u1 ? u2 : u1
      const [lu] = (await tx.execute(
        dsql`SELECT merged_into FROM brain_entity WHERE id = ${loserU}`,
      )) as unknown as Array<{ merged_into: string | null }>
      expect(lu!.merged_into).toBe(settled!.mergedInto)
    })
  })
})
