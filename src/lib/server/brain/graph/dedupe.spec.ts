import { describe, expect, it } from 'vitest'
import type { BrainDedupeStatus } from '$lib/server/db/company-graph.schema'
import {
  mergeDirection,
  runDedupePass,
  verdictOf,
  applyAnswer,
  type DecideOutcome,
  type DedupeCandidate,
  type DedupeDeps,
  type DedupeEntity,
  type DedupePair,
  type DedupeStore,
} from './dedupe'
import { brainEntityDuplicate } from './dedupe-kind'

const ent = (id: string, over: Partial<DedupeEntity> = {}): DedupeEntity => ({
  id,
  label: id,
  aliases: [],
  memberUserId: null,
  mentions: 0,
  createdAt: new Date('2026-01-01'),
  ...over,
})

type Row = Parameters<DedupeStore['record']>[0]

function fakeStore(cands: DedupeCandidate[]) {
  const rows = new Map<string, Row & { id: string }>()
  const live = new Map<string, DedupeEntity>()
  for (const c of cands) live.set(c.a.id, c.a).set(c.b.id, c.b)
  const key = (a: string, b: string) => `${a}|${b}`
  const pairOf = (r: Row & { id: string }): DedupePair => ({
    ...r,
    aLabel: r.entityA,
    bLabel: r.entityB,
    updatedAt: new Date(),
  })
  const store: DedupeStore = {
    candidates: async (_k, _d, limit) =>
      cands
        .filter((c) => !rows.has(key(c.a.id, c.b.id)) && live.has(c.a.id) && live.has(c.b.id))
        .slice(0, limit),
    record: async (row) => {
      const id = rows.get(key(row.entityA, row.entityB))?.id ?? `p${rows.size + 1}`
      rows.set(key(row.entityA, row.entityB), { ...row, id })
    },
    pairs: async (status) =>
      [...rows.values()].filter((r) => status === null || r.status === status).map(pairOf),
    pair: async (id) => [...rows.values()].map(pairOf).find((p) => p.id === id) ?? null,
    counts: async () => {
      const out: Record<BrainDedupeStatus, number> = { merged: 0, different: 0, waiting: 0 }
      for (const r of rows.values()) out[r.status]++
      return out
    },
    liveEntities: async (ids) => ids.flatMap((id) => (live.has(id) ? [live.get(id)!] : [])),
  }
  return { store, rows, live }
}

function deps(cands: DedupeCandidate[], answers: Record<string, DecideOutcome>) {
  const f = fakeStore(cands)
  const merges: Array<[string, string, string]> = []
  const asked: string[] = []
  const human = new Map<string, { choice: 'same' | 'different'; by: string }>()
  const d: DedupeDeps = {
    store: f.store,
    owner: async () => 'owner-1',
    decide: async (input) => {
      asked.push(`${input.a.id}|${input.b.id}`)
      expect(input.askUserId).toBe('owner-1')
      return answers[`${input.a.id}|${input.b.id}`]!
    },
    answerOf: async (id) => human.get(id) ?? null,
    merge: async (from, into, decisionId) => {
      merges.push([from, into, decisionId])
      f.live.delete(from)
    },
  }
  return { d, merges, asked, human, ...f }
}

const pair = (a: DedupeEntity, b: DedupeEntity, distance = 0.1): DedupeCandidate => ({
  kind: 'person',
  a,
  b,
  distance,
})

describe('brain.entity_duplicate', () => {
  it('is enforced with the closed set same/different, and unsure goes to the owner', () => {
    expect(brainEntityDuplicate.status).toBe('enforced')
    expect(brainEntityDuplicate.choices).toEqual(['same', 'different'])
    expect(brainEntityDuplicate.lowConfidence).toBeGreaterThan(0)
    const input = {
      kind: 'person' as const,
      a: { id: 'a', label: 'Ann', aliases: [], member: false },
      b: { id: 'b', label: 'Ann K', aliases: [], member: false },
      askUserId: 'o',
    }
    expect(brainEntityDuplicate.ask!.who(input)).toBe('o')
    expect(brainEntityDuplicate.logInput(input)).toEqual({
      kind: 'person',
      a: 'a',
      aLabel: 'Ann',
      b: 'b',
      bLabel: 'Ann K',
    })
  })
})

describe('verdictOf', () => {
  it('maps decided same → merge, different → different, pending → waiting', () => {
    expect(
      verdictOf({ outcome: 'decided', choice: 'same', source: 'jev', decisionId: 'd' }, 'o'),
    ).toEqual({ action: 'merge', decisionId: 'd', decidedBy: 'jev' })
    expect(
      verdictOf({ outcome: 'decided', choice: 'different', source: 'jev', decisionId: 'd' }, 'o')
        .action,
    ).toBe('different')
    expect(
      verdictOf({ outcome: 'decided', choice: 'same', source: 'human', decisionId: 'd' }, 'o')
        .decidedBy,
    ).toBe('o')
    expect(verdictOf({ outcome: 'pending', decisionId: 'q' }, 'o')).toEqual({
      action: 'waiting',
      decisionId: 'q',
      decidedBy: null,
    })
  })
  it('fails loud on an observed (not enforced) result', () => {
    expect(() => verdictOf({ outcome: 'observed', decisionId: 'x' }, 'o')).toThrow(/enforced/)
  })
})

describe('mergeDirection', () => {
  it('keeps the member, else the more mentioned, else the older', () => {
    expect(mergeDirection(ent('a'), ent('b', { memberUserId: 'u' }))).toEqual({
      from: 'a',
      into: 'b',
    })
    expect(mergeDirection(ent('a', { mentions: 5 }), ent('b', { mentions: 2 }))).toEqual({
      from: 'b',
      into: 'a',
    })
    expect(mergeDirection(ent('a', { createdAt: new Date('2026-02-01') }), ent('b'))).toEqual({
      from: 'a',
      into: 'b',
    })
  })
})

describe('runDedupePass', () => {
  it('merges only on a sure same, remembers different, turns unsure into a waiting suggestion', async () => {
    const [a, b, c, d1, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ent(id))
    const t = deps([pair(a!, b!), pair(c!, d1!), pair(e!, f!)], {
      'a|b': { outcome: 'decided', choice: 'same', source: 'jev', decisionId: 'D1' },
      'c|d': { outcome: 'decided', choice: 'different', source: 'jev', decisionId: 'D2' },
      'e|f': { outcome: 'pending', decisionId: 'Q3' },
    })
    const r = await runDedupePass(t.d)
    expect(r).toEqual({ looked: 3, merged: 1, different: 1, waiting: 1, settled: 0 })
    expect(t.merges).toEqual([['b', 'a', 'D1']])
    expect(await t.store.counts()).toEqual({ merged: 1, different: 1, waiting: 1 })
    expect((await t.store.pairs('merged', 10))[0]).toMatchObject({
      decidedBy: 'jev',
      decisionId: 'D1',
      mergedInto: 'a',
    })
  })

  it('is idempotent: a second pass asks no pair again', async () => {
    const t = deps([pair(ent('c'), ent('d')), pair(ent('e'), ent('f'))], {
      'c|d': { outcome: 'decided', choice: 'different', source: 'jev', decisionId: 'D2' },
      'e|f': { outcome: 'pending', decisionId: 'Q3' },
    })
    await runDedupePass(t.d)
    const again = await runDedupePass(t.d)
    expect(again).toEqual({ looked: 0, merged: 0, different: 0, waiting: 0, settled: 0 })
    expect(t.asked).toEqual(['c|d', 'e|f'])
  })

  it('settles a waiting pair once a person answered its question', async () => {
    const t = deps([pair(ent('e', { mentions: 1 }), ent('f'))], {
      'e|f': { outcome: 'pending', decisionId: 'Q3' },
    })
    await runDedupePass(t.d)
    t.human.set('Q3', { choice: 'same', by: 'admin-2' })
    const r = await runDedupePass(t.d)
    expect(r.settled).toBe(1)
    expect(t.merges).toEqual([['f', 'e', 'Q3']])
    expect((await t.store.pairs('merged', 10))[0]).toMatchObject({
      decidedBy: 'admin-2',
      mergedInto: 'e',
    })
  })

  it('skips pairs whose entity was merged earlier in the same pass', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ent(id))
    const t = deps([pair(a!, b!), pair(a!, c!)], {
      'a|b': { outcome: 'decided', choice: 'same', source: 'jev', decisionId: 'D1' },
    })
    const r = await runDedupePass(t.d)
    expect(r.looked).toBe(1)
    expect(t.asked).toEqual(['a|b'])
  })

  it('fails loud on a decision failure and records nothing for that pair', async () => {
    const t = deps([pair(ent('a'), ent('b'))], {})
    t.d.decide = async () => {
      throw new Error('daily AI cap reached')
    }
    await expect(runDedupePass(t.d)).rejects.toThrow(/cap/)
    expect(t.rows.size).toBe(0)
  })
})

describe('applyAnswer', () => {
  it('closes a pair as different when one side is gone', async () => {
    const t = deps([pair(ent('e'), ent('f'))], { 'e|f': { outcome: 'pending', decisionId: 'Q' } })
    await runDedupePass(t.d)
    t.live.delete('f')
    const p = (await t.store.pairs('waiting', 1))[0]!
    expect(await applyAnswer(t.d, p, { choice: 'same', by: 'u' })).toEqual({
      status: 'different',
      mergedInto: null,
      gone: true,
    })
    expect(t.merges).toEqual([])
  })
  it('remembers a person’s different', async () => {
    const t = deps([pair(ent('e'), ent('f'))], { 'e|f': { outcome: 'pending', decisionId: 'Q' } })
    await runDedupePass(t.d)
    const p = (await t.store.pairs('waiting', 1))[0]!
    expect(await applyAnswer(t.d, p, { choice: 'different', by: 'u' })).toMatchObject({
      status: 'different',
      gone: false,
    })
    expect(await runDedupePass(t.d)).toMatchObject({ looked: 0 })
  })
})
