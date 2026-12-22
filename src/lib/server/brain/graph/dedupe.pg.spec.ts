import type { EntityDuplicateInput } from './dedupe-kind'
import type { BrainEntityKind } from './kinds'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportToBrain } from '$lib/server/brain/intake/port'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { runDedupePass, type DedupeDeps, type ClefAnswer } from './dedupe'
import { pgDedupeStore } from './dedupe-store'
import { NamePairs } from './name-match'
import { mergeEntities, writeContent } from './store'
import { TEST_DIMS } from './testing'

/**
 * The background dedupe on the test database (round 6 X8): candidates by name (and near organisations),
 * the pair log, and a full pass with the real store and the real merge (mergeEntities, as
 * mergeLive runs it). Runs on the superuser handle like production's brain admin pool
 * (brainIntakeDb: brain_dedupe_pair has RLS forced and no member policy). Every case runs in a
 * rolled-back transaction; Clef is a deterministic double keyed by label.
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

  async function question(
    tx: AppDatabase,
    id: string,
    outcome: 'pending' | 'observed',
    answer: string | null,
    kind = 'brain.entity_duplicate',
  ) {
    await tx.execute(dsql`
      INSERT INTO decision_log (id, kind, module, status, outcome, input_digest, input, requested_by, ask_user_id, question, human_choice, labelled_by, labelled_at)
      VALUES (${id}, ${kind}, 'brain', 'enforced', ${outcome}, ${id}, '{}'::jsonb, ${anna}, ${anna}, 'Same?',
              ${answer}, ${answer ? anna : null}, ${answer ? new Date().toISOString() : null}::timestamptz)`)
  }

  const ordered = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string]

  it('candidates: matching names however far, different names only for very near organisations', async () => {
    await inRolledBackTx(async (tx) => {
      const store = pgDedupeStore(tx)
      const find = async (limit = 50) =>
        store.candidates(
          await new NamePairs().update(await store.names(['person', 'organisation'])),
          0.04,
          limit,
        )
      // Spellings of one name, far apart by vector.
      const slade1 = await entity(tx, 'person', 'Matt Sladeworth', vec(base))
      const slade2 = await entity(tx, 'person', 'Matthew Sladeworth', vec(base, 1.2))
      // Two different people with nearly the same vector: never a pair.
      const heiko = await entity(tx, 'person', 'Heikolas', vec(base + 10))
      const stein = await entity(tx, 'person', 'Steinhagener', vec(base + 10, 0.05))
      // Organisations: a translation is very near; a merely similar one is not.
      const bankDe = await entity(tx, 'organisation', 'Weltenbank', vec(base + 20))
      const bankEn = await entity(tx, 'organisation', 'The Global Lender', vec(base + 20, 0.1))
      const lkm = await entity(tx, 'organisation', 'LKMX GmbH', vec(base + 30))
      const hasen = await entity(tx, 'organisation', 'Joscha Hasenfeld GmbH', vec(base + 30, 0.6))
      // Two members, a merged one and a recorded pair never come back.
      const memA = await entity(tx, 'person', 'Annabel Bergson', vec(base + 40), { member: anna })
      const memB = await entity(tx, 'person', 'A. Bergson', vec(base + 40, 0.1), { member: ben })
      const live = await entity(tx, 'person', 'Livia Leeward', vec(base + 50))
      const gone = await entity(tx, 'person', 'Liv Leeward', vec(base + 50, 0.1))
      await tx.execute(dsql`UPDATE brain_entity SET merged_into = ${live} WHERE id = ${gone}`)
      const rec1 = await entity(tx, 'person', 'Recarda Onefield', vec(base + 60))
      const rec2 = await entity(tx, 'person', 'R. Onefield', vec(base + 60, 0.1))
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
        namesSeen: 0,
        mentionsSeen: 0,
      })

      const mine = new Set([
        ...[slade1, slade2, heiko, stein, bankDe, bankEn, lkm, hasen],
        ...[memA, memB, live, gone, rec1, rec2],
      ])
      const got = (await find()).filter((c) => mine.has(c.a.id) || mine.has(c.b.id))
      expect(got.map((c) => [c.a.id, c.b.id])).toEqual([
        ordered(bankDe, bankEn),
        ordered(slade1, slade2),
      ])
      expect(got.map((c) => c.kind)).toEqual(['organisation', 'person'])
      expect(got[1]!.distance).toBeCloseTo(1 - 1 / Math.hypot(1, 1.2), 4)
      expect(await find(1)).toHaveLength(1)
      expect(await store.candidates([], 0, 50)).toEqual([])
    })
  })

  it('forget: drops only pairs left apart whose names do not match and that are no near organisations', async () => {
    await inRolledBackTx(async (tx) => {
      const store = pgDedupeStore(tx)
      const left = async (
        kind: 'person' | 'organisation',
        distance: number,
        status: 'waiting' | 'different' = 'waiting',
      ) => {
        const [a, b] = ordered(
          await entity(tx, kind, `x ${randomUUID()}`, vec(base)),
          await entity(tx, kind, `y ${randomUUID()}`, vec(base)),
        )
        await store.record({
          entityA: a,
          entityB: b,
          kind,
          distance,
          status,
          decisionId: 'd',
          decidedBy: null,
          mergedInto: null,
          namesSeen: null,
          mentionsSeen: null,
        })
        return { a, b }
      }
      const silly = await left('person', 0.01)
      const sillyOrg = await left('organisation', 0.15)
      const named = await left('person', 0.2)
      const nearOrg = await left('organisation', 0.03)
      const decided = await left('person', 0.1, 'different')
      expect(await store.forget([named], 0.04)).toBeGreaterThanOrEqual(2)
      const still = new Set((await store.pairs(null, 1000)).map((p) => p.entityA))
      expect([silly, sillyOrg].map((p) => still.has(p.a))).toEqual([false, false])
      expect([named, nearOrg, decided].map((p) => still.has(p.a))).toEqual([true, true, true])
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
        namesSeen: 0,
        mentionsSeen: 0,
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
        namesSeen: 2,
        mentionsSeen: 1,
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

  it('a pass merges the sure same, remembers the sure different, leaves the unsure apart, and looks at nothing twice without new evidence', async () => {
    await inRolledBackTx(async (tx) => {
      // Pair 1 (sure same): the loser has fewer mentions, and its own activity and alias.
      const keep = await entity(tx, 'person', 'Maria Lopez', vec(base + 100))
      const lose = await entity(tx, 'person', 'Mariana Lopez', vec(base + 100, 0.1))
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
        'Maria Lopez|Mariana Lopez': { choice: 'same', confidence: 0.95 },
        'Northwind|Northwind Traders': { choice: 'different', confidence: 0.95 },
        'Sam Lee|Samuel Lee': { choice: 'same', confidence: 0.4 },
      }
      const decisionIds = new Map<string, string>()
      const decide = async (input: EntityDuplicateInput, payer: string): Promise<ClefAnswer> => {
        if (!mine.has(input.a.id) || !mine.has(input.b.id))
          throw new Error(`A pair outside this run was asked: ${input.a.label} / ${input.b.label}`)
        expect(payer).toBe(anna)
        asked.push(input)
        const key = [input.a.label, input.b.label].sort().join('|')
        const v = verdicts[key]
        if (!v) throw new Error(`No verdict for ${key}`)
        if (!decisionIds.has(key)) decisionIds.set(key, randomUUID())
        return { ...v, decisionId: decisionIds.get(key)! }
      }
      const merges: Array<string | null> = []
      const deps: DedupeDeps = {
        store: pgDedupeStore(tx),
        names: new NamePairs(),
        owner: async () => anna,
        decide,
        merge: async (from, into, decisionId) => {
          merges.push(decisionId)
          await mergeEntities(tx, from, into, { decisionIds: decisionId ? [decisionId] : [] })
        },
      }

      const first = await runDedupePass(deps, 50)
      expect(first).toEqual({
        looked: 3,
        merged: 1,
        different: 1,
        waiting: 1,
        settled: 0,
        forgotten: 0,
      })
      expect(asked).toHaveLength(3)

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
        dsql`SELECT label, entity_id FROM brain_entity_alias WHERE label IN ('M. Lopez', 'Mariana Lopez') AND entity_id IN (${keep}, ${lose})`,
      )) as unknown as Array<{ label: string; entity_id: string }>
      expect(aliasOwners.map((r) => r.label).sort()).toEqual(['M. Lopez', 'Mariana Lopez'])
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
        decision_ids: [decisionIds.get('Maria Lopez|Mariana Lopez')!],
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
        decisionId: decisionIds.get('Maria Lopez|Mariana Lopez')!,
        kind: 'person',
      })
      expect(byPair(d1, d2)).toMatchObject({
        status: 'different',
        mergedInto: null,
        decidedBy: 'jev',
        decisionId: decisionIds.get('Northwind|Northwind Traders')!,
        kind: 'organisation',
      })
      const waiting = byPair(u1, u2)
      expect(waiting).toMatchObject({
        status: 'waiting',
        mergedInto: null,
        decidedBy: null,
        decisionId: decisionIds.get('Sam Lee|Samuel Lee')!,
      })
      expect(merges).toEqual([decisionIds.get('Maria Lopez|Mariana Lopez')!])

      // Second pass: no new evidence, so nothing is looked at.
      const second = await runDedupePass(deps, 50)
      expect(second).toEqual({
        looked: 0,
        merged: 0,
        different: 0,
        waiting: 0,
        settled: 0,
        forgotten: 0,
      })
      expect(asked).toHaveLength(3)

      // A question from before 0249 that a person answered in Needs you is applied by the next pass.
      await question(tx, waiting.decisionId!, 'pending', 'same')
      const third = await runDedupePass(deps, 50)
      expect(third).toEqual({
        looked: 0,
        merged: 0,
        different: 0,
        waiting: 0,
        settled: 1,
        forgotten: 0,
      })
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

  it('evidence: what both were observed doing, between them, and the items that name both', async () => {
    await inRolledBackTx(async (tx) => {
      const x = await entity(tx, 'person', 'Mira', vec(base))
      const y = await entity(tx, 'person', 'Tobias', vec(base, 0.1))
      const project = await entity(tx, 'project', 'Atlas', vec(base + 10))
      const leads = { actorEntityId: x, verb: 'leads' as const, objectEntityId: project }
      await content(tx, 'e1', [x, project], [leads])
      await content(
        tx,
        'e2',
        [x, y],
        [leads, { actorEntityId: y, verb: 'leads', objectEntityId: x }],
      )
      expect(await pgDedupeStore(tx).evidence(x, y)).toEqual({
        a: ['Mira leads Atlas', 'Tobias leads Mira'],
        b: ['Tobias leads Mira'],
        between: ['Tobias leads Mira'],
        namedTogether: 1,
      })
    })
  })

  it('reconsider: a pair left apart comes back only on new evidence, never for two members', async () => {
    await inRolledBackTx(async (tx) => {
      const store = pgDedupeStore(tx)
      const x = await entity(tx, 'person', 'Sam Lee', vec(base))
      const y = await entity(tx, 'person', 'Samuel Lee', vec(base, 0.1))
      const [a, b] = ordered(x, y)
      const left = (
        namesSeen: number | null,
        mentionsSeen: number | null,
        status: 'waiting' | 'different' = 'waiting',
      ) =>
        store.record({
          entityA: a,
          entityB: b,
          kind: 'person',
          distance: 0.01,
          status,
          decisionId: 'd',
          decidedBy: null,
          mergedInto: null,
          namesSeen,
          mentionsSeen,
        })
      const back = async () =>
        (await store.reconsider(1000)).some((c) => c.a.id === a && c.b.id === b)
      await left(null, null) // looked at before 0249: once more, with evidence
      expect(await back()).toBe(true)
      await left(0, 0)
      expect(await back()).toBe(false)
      // Mentions of one side alone say nothing new about the other.
      await content(tx, 'r1', [x])
      await content(tx, 'r2', [x])
      expect(await back()).toBe(false)
      await left(0, 1)
      await content(tx, 'r3', [x, y])
      expect(await back()).toBe(false)
      await content(tx, 'r4', [y])
      expect(await back()).toBe(true)
      await left(0, 2)
      expect(await back()).toBe(false)
      await alias(tx, y, 'person', 'Sammy')
      expect(await back()).toBe(true)
      await left(0, 2, 'different')
      expect(await back()).toBe(false)
      await left(0, 2)
      await tx.execute(dsql`UPDATE brain_entity SET member_user_id = ${anna} WHERE id = ${x}`)
      expect(await back()).toBe(true)
      await tx.execute(dsql`UPDATE brain_entity SET member_user_id = ${ben} WHERE id = ${y}`)
      expect(await back()).toBe(false)
      await expect(
        tx.transaction((t) => mergeEntities(t as unknown as AppDatabase, x, y)),
      ).rejects.toThrow(/Two members/)
    })
  })

  it('0249 closes the open duplicate questions, and only those', async () => {
    await inRolledBackTx(async (tx) => {
      const [open, answered, other] = [randomUUID(), randomUUID(), randomUUID()]
      await question(tx, open, 'pending', null)
      await question(tx, answered, 'pending', 'same')
      await question(tx, other, 'pending', null, 'drive.folder_fit')
      for (const stmt of readFileSync('drizzle/0249_brain_dedupe_decides.sql', 'utf8').split(
        '--> statement-breakpoint',
      ))
        await tx.execute(dsql.raw(stmt))
      const got = (await tx.execute(
        dsql`SELECT id, outcome FROM decision_log WHERE requested_by = ${anna}`,
      )) as unknown as Array<{ id: string; outcome: string }>
      expect(Object.fromEntries(got.map((r) => [r.id, r.outcome]))).toEqual({
        [open]: 'observed',
        [answered]: 'pending',
        [other]: 'pending',
      })
    })
  })
})
