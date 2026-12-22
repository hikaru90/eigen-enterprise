import { describe, expect, it } from 'vitest'
import type { BrainDedupeStatus } from '$lib/server/db/company-graph.schema'
import {
  mergeDirection,
  runDedupePass,
  verdictOf,
  applyAnswer,
  type DedupeCandidate,
  type DedupeDeps,
  type DedupeEntity,
  type DedupePair,
  type DedupeStore,
  type ClefAnswer,
} from './dedupe'
import { brainEntityDuplicate, type EntityDuplicateInput } from './dedupe-kind'
import { NamePairs, type IdPair } from './name-match'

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
  const human = new Map<string, { choice: 'same' | 'different'; by: string }>()
  const changed: DedupeCandidate[] = []
  const forgetWith: IdPair[][] = []
  const store: DedupeStore = {
    reconsider: async (limit) => changed.splice(0, limit),
    evidence: async (a, b) => ({
      a: [`${a} works_at Acme`],
      b: [`${b} works_at Globex`],
      between: [`${a} contacted ${b}`],
      namedTogether: 2,
    }),
    answered: async () =>
      [...rows.values()]
        .filter((r) => r.status === 'waiting' && human.has(r.decisionId!))
        .map((r) => ({ pair: pairOf(r), answer: human.get(r.decisionId!)! })),
    names: async () =>
      [...live.values()].map((e) => ({
        id: e.id,
        label: e.label,
        kind: 'person' as const,
        member: e.memberUserId !== null,
      })),
    forget: async (byName) => {
      forgetWith.push(byName)
      return 0
    },
    candidates: async (_names, _d, limit) =>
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
  return { store, rows, live, human, changed, forgetWith }
}

function deps(cands: DedupeCandidate[], answers: Record<string, ClefAnswer>) {
  const f = fakeStore(cands)
  const merges: Array<[string, string, string | null]> = []
  const asked: string[] = []
  const inputs: EntityDuplicateInput[] = []
  const d: DedupeDeps = {
    store: f.store,
    names: new NamePairs(),
    owner: async () => 'owner-1',
    decide: async (input, payer) => {
      asked.push(`${input.a.id}|${input.b.id}`)
      inputs.push(input)
      expect(payer).toBe('owner-1')
      return answers[`${input.a.id}|${input.b.id}`]!
    },
    merge: async (from, into, decisionId) => {
      merges.push([from, into, decisionId])
      f.live.delete(from)
    },
  }
  return { d, merges, asked, inputs, ...f }
}

const pair = (a: DedupeEntity, b: DedupeEntity, distance = 0.1): DedupeCandidate => ({
  kind: 'person',
  a,
  b,
  distance,
})

describe('brain.entity_duplicate', () => {
  const side = (id: string, label: string) => ({
    id,
    label,
    aliases: [],
    member: false,
    mentions: 3,
    observed: [`${label} works_at Acme`],
  })
  const input: EntityDuplicateInput = {
    kind: 'person',
    a: side('a', 'Ann'),
    b: side('b', 'Ben'),
    namedTogether: 2,
    between: ['Ann contacted Ben'],
  }
  it('is enforced with the closed set same/different and never asks a person', () => {
    expect(brainEntityDuplicate.status).toBe('enforced')
    expect(brainEntityDuplicate.choices).toEqual(['same', 'different'])
    expect(brainEntityDuplicate.lowConfidence).toBe(0)
    expect(brainEntityDuplicate.ask).toBeUndefined()
  })
  it('reads the observed evidence beside the names; the log keeps only the names', () => {
    expect(JSON.parse(brainEntityDuplicate.state(input))).toEqual({
      kind: 'person',
      first: {
        name: 'Ann',
        alsoKnownAs: [],
        companyMember: false,
        mentionedInItems: 3,
        observed: ['Ann works_at Acme'],
      },
      second: {
        name: 'Ben',
        alsoKnownAs: [],
        companyMember: false,
        mentionedInItems: 3,
        observed: ['Ben works_at Acme'],
      },
      itemsNamingBoth: 2,
      observedBetweenThem: ['Ann contacted Ben'],
    })
    expect(brainEntityDuplicate.logInput(input)).toEqual({
      kind: 'person',
      a: 'a',
      aLabel: 'Ann',
      b: 'b',
      bLabel: 'Ben',
    })
  })
})

describe('verdictOf', () => {
  it('acts only on a sure answer; an unsure one, same or different, leaves the pair apart', () => {
    const of = (choice: 'same' | 'different', confidence: number) =>
      verdictOf({ choice, confidence, decisionId: 'd' })
    expect(of('same', 0.9)).toEqual({ action: 'merge', decisionId: 'd', decidedBy: 'jev' })
    expect(of('different', 0.95).action).toBe('different')
    expect(of('same', 0.89)).toEqual({ action: 'waiting', decisionId: 'd', decidedBy: null })
    expect(of('different', 0.5).action).toBe('waiting')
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
  it('merges only on a sure same, remembers different, leaves the unsure apart', async () => {
    const [a, b, c, d1, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ent(id))
    const t = deps([pair(a!, b!), pair(c!, d1!), pair(e!, f!)], {
      'a|b': { choice: 'same', confidence: 0.95, decisionId: 'D1' },
      'c|d': { choice: 'different', confidence: 0.95, decisionId: 'D2' },
      'e|f': { choice: 'same', confidence: 0.6, decisionId: 'Q3' },
    })
    const r = await runDedupePass(t.d)
    expect(r).toEqual({ looked: 3, merged: 1, different: 1, waiting: 1, settled: 0, forgotten: 0 })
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
      'c|d': { choice: 'different', confidence: 0.95, decisionId: 'D2' },
      'e|f': { choice: 'same', confidence: 0.6, decisionId: 'Q3' },
    })
    await runDedupePass(t.d)
    const again = await runDedupePass(t.d)
    expect(again).toEqual({
      looked: 0,
      merged: 0,
      different: 0,
      waiting: 0,
      settled: 0,
      forgotten: 0,
    })
    expect(t.asked).toEqual(['c|d', 'e|f'])
  })

  it('merges identical names without asking the model', async () => {
    const t = deps(
      [pair(ent('a', { label: 'Jörg Müller' }), ent('b', { label: 'joerg  mueller ' }))],
      {},
    )
    expect(await runDedupePass(t.d)).toMatchObject({ looked: 1, merged: 1 })
    expect(t.asked).toEqual([])
    expect(t.merges).toEqual([['b', 'a', null]])
    expect([...t.rows.values()][0]).toMatchObject({
      status: 'merged',
      decidedBy: 'name',
      decisionId: null,
    })
  })

  it('hands the store only the pairs whose names match, to find and to keep', async () => {
    const [a, b, c] = [
      ent('a', { label: 'Matt Slade' }),
      ent('b', { label: 'Matthew Slade' }),
      ent('c', { label: 'Heiko' }),
    ]
    const t = deps([pair(a, b)], { 'a|b': { choice: 'same', confidence: 0.5, decisionId: 'D' } })
    t.live.set('c', c)
    await runDedupePass(t.d)
    expect(t.forgetWith).toEqual([[{ a: 'a', b: 'b' }]])
  })

  it('asks with the evidence of both entries', async () => {
    const t = deps([pair(ent('e', { mentions: 4 }), ent('f'))], {
      'e|f': { choice: 'different', confidence: 0.95, decisionId: 'D' },
    })
    await runDedupePass(t.d)
    expect(t.inputs[0]).toMatchObject({
      a: { mentions: 4, observed: ['e works_at Acme'] },
      b: { observed: ['f works_at Globex'] },
      between: ['e contacted f'],
      namedTogether: 2,
    })
  })

  it('looks again at a pair left apart when there is new evidence', async () => {
    const c = pair(ent('e'), ent('f'))
    const t = deps([c], { 'e|f': { choice: 'same', confidence: 0.6, decisionId: 'D' } })
    await runDedupePass(t.d)
    t.changed.push({
      ...c,
      a: ent('e', { aliases: ['E.', 'Ee'], mentions: 3 }),
      b: ent('f', { mentions: 2 }),
    })
    t.d.decide = async () => ({ choice: 'same', confidence: 0.97, decisionId: 'D2' })
    expect(await runDedupePass(t.d, 1)).toMatchObject({ looked: 1, merged: 1 })
    expect([...t.rows.values()][0]).toMatchObject({
      status: 'merged',
      namesSeen: 2,
      mentionsSeen: 2,
    })
  })

  it('settles a waiting pair once a person answered its question', async () => {
    const t = deps([pair(ent('e', { mentions: 1 }), ent('f'))], {
      'e|f': { choice: 'same', confidence: 0.6, decisionId: 'Q3' },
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
      'a|b': { choice: 'same', confidence: 0.95, decisionId: 'D1' },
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
    const t = deps([pair(ent('e'), ent('f'))], {
      'e|f': { choice: 'same', confidence: 0.6, decisionId: 'Q' },
    })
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
    const t = deps([pair(ent('e'), ent('f'))], {
      'e|f': { choice: 'same', confidence: 0.6, decisionId: 'Q' },
    })
    await runDedupePass(t.d)
    const p = (await t.store.pairs('waiting', 1))[0]!
    expect(await applyAnswer(t.d, p, { choice: 'different', by: 'u' })).toMatchObject({
      status: 'different',
      gone: false,
    })
    expect(await runDedupePass(t.d)).toMatchObject({ looked: 0 })
  })
})
