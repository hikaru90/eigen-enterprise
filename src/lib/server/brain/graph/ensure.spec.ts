import { describe, expect, it, vi } from 'vitest'
import { BrainEntityConflictError, isBrainEntityConflict, type BrainEntityIdentifier } from '../../../../../contracts/sdk/official/brain-intake'
import { ENSURE_ATTEMPTS, ensureEntity, planEnsure, type EnsureDeps, type EnsureStore } from './ensure'
import type { GraphEntity, Member } from './resolve'

/**
 * brainEntitiesOf(ctx).ensure (CRM, coreApi 1.6.0) over an in-memory store whose transaction rolls
 * back on a throw, like Postgres: find by identifier, else by the structural key, else create on the
 * brain's own path; a conflict changes nothing; a claim lost to a concurrent writer repeats the attempt.
 */

type State = {
  entities: Array<GraphEntity & { embedding: number[] | null }>
  aliases: Array<{ entityId: string; kind: string; key: string }>
  identifiers: Map<string, BrainEntityIdentifier & { entityId: string }>
  logs: Array<{ method: string; entityId: string; mentionKey: string }>
  n: number
}

function memory(members: Member[] = []) {
  let state: State = { entities: [], aliases: [], identifiers: new Map(), logs: [], n: 0 }
  /** Called before every claim (a concurrent writer's chance to take the identifier). */
  let beforeClaim: (kind: string, value: string) => void = () => {}
  /** Writes of a concurrent transaction that committed meanwhile: they survive this one's rollback. */
  let committedElsewhere: Array<() => void> = []
  const clone = (s: State): State => ({ ...s, entities: s.entities.map((e) => ({ ...e })), aliases: [...s.aliases], identifiers: new Map(s.identifiers), logs: [...s.logs] })
  const keep = (entityId: string, kind: 'email' | 'domain', value: string, source: string, addedBy: string | null) =>
    state.identifiers.set(`${kind}:${value}`, { entityId, kind, value, source, addedBy, createdAt: '2026-12-15T00:00:00.000Z' })
  const claim = (entityId: string, kind: 'email' | 'domain', value: string, source: string, addedBy: string | null) => {
    beforeClaim(kind, value)
    const held = state.identifiers.get(`${kind}:${value}`)
    if (held) return { holderId: held.entityId, attached: false }
    keep(entityId, kind, value, source, addedBy)
    return { holderId: entityId, attached: true }
  }
  const store: EnsureStore = {
    memberByEmail: async (e) => members.find((m) => m.email === e) ?? null,
    memberById: async (id) => members.find((m) => m.userId === id) ?? null,
    entityOfMember: async (id) => state.entities.find((e) => e.memberUserId === id) ?? null,
    entityByKey: async (kind, key) => state.entities.find((e) => e.kind === kind && e.canonicalKey === key) ?? null,
    entityByIdentifier: async (kind, value) => state.entities.find((e) => e.id === state.identifiers.get(`${kind}:${value}`)?.entityId) ?? null,
    createEntity: async (e) => {
      const held = state.entities.find((x) => x.kind === e.kind && x.canonicalKey === e.canonicalKey)
      if (held) return held
      const row = { id: `e${++state.n}`, ...e }
      state.entities.push(row)
      return row
    },
    addAlias: async (entityId, kind, key) => {
      if (!state.aliases.some((a) => a.kind === kind && a.key === key)) state.aliases.push({ entityId, kind, key })
    },
    claimIdentifier: async (entityId, kind, value, source) => claim(entityId, kind, value, source, null),
    claim: async (entityId, kind, value, opts) => claim(entityId, kind, value, opts.source, opts.addedBy),
    identifiersOf: async (entityId) =>
      [...state.identifiers.values()]
        .filter((i) => i.entityId === entityId)
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value))
        .map(({ entityId: _e, ...i }) => i),
    log: async (row) => void state.logs.push(row),
  }
  const embed = vi.fn(async (label: string) => [label.length])
  const deps: EnsureDeps = {
    store,
    embed,
    transaction: async (fn) => {
      const before = clone(state)
      committedElsewhere = []
      try {
        return await fn(store)
      } catch (err) {
        state = before
        for (const write of committedElsewhere) write()
        throw err
      }
    },
  }
  return {
    deps,
    embed,
    state: () => state,
    seed: (e: { kind: GraphEntity['kind']; label: string; ids?: Array<['email' | 'domain', string]> }) => {
      const row = { id: `s${++state.n}`, kind: e.kind, canonicalKey: e.label.toLowerCase(), label: e.label, memberUserId: null, embedding: null }
      state.entities.push(row)
      for (const [kind, value] of e.ids ?? []) keep(row.id, kind, value, 'intake', null)
      return row
    },
    onClaim: (fn: (kind: string, value: string) => void) => {
      beforeClaim = fn
    },
    keep,
    /** A concurrent writer's committed write: applied now, and again after a rollback of this transaction. */
    elsewhere: (write: () => void) => {
      write()
      committedElsewhere.push(write)
    },
  }
}

const crm = { moduleId: 'crm', by: 'ana' }

describe('planEnsure: the input, checked and normalised (structure only)', () => {
  it('a person takes addresses (normalised, unique, sorted); its key is the first one', () => {
    expect(planEnsure({ kind: 'person', identifiers: [{ kind: 'email', value: ' Zoe@Acme.test ' }, { kind: 'email', value: 'bob@acme.test' }, { kind: 'email', value: 'BOB@acme.test' }], label: ' Bob Stone ' }, 'crm')).toEqual({
      kind: 'person',
      label: 'Bob Stone',
      aliasKey: 'bob stone',
      identifiers: [
        { kind: 'email', value: 'bob@acme.test' },
        { kind: 'email', value: 'zoe@acme.test' },
      ],
      canonicalKey: 'email:bob@acme.test',
    })
  })

  it('an organisation takes domains (any host or URL → its registrable domain); free mail is refused', () => {
    expect(planEnsure({ kind: 'organisation', identifiers: [{ kind: 'domain', value: 'https://www.Acme.co.uk/about' }], label: 'Acme' }, 'crm')).toMatchObject({
      identifiers: [{ kind: 'domain', value: 'acme.co.uk' }],
      canonicalKey: 'domain:acme.co.uk',
    })
    expect(() => planEnsure({ kind: 'organisation', identifiers: [{ kind: 'domain', value: 'gmail.com' }], label: 'Gmail' }, 'crm')).toThrow(/free-mail/)
  })

  it('a deal is keyed by the module’s own ref, never by an identifier', () => {
    expect(planEnsure({ kind: 'deal', identifiers: [], label: 'Acme renewal', ref: 'rec-1' }, 'crm')).toMatchObject({ identifiers: [], canonicalKey: 'module:crm:rec-1' })
    expect(() => planEnsure({ kind: 'deal', identifiers: [], label: 'Acme renewal' }, 'crm')).toThrow(/needs its `ref`/)
    expect(() => planEnsure({ kind: 'deal', identifiers: [{ kind: 'domain', value: 'acme.test' }], label: 'x', ref: 'r' }, 'crm')).toThrow(/No identifier keys a deal/)
  })

  it('refuses what does not fit: a wrong kind, an identifier of the other kind, none, a ref off a deal, an empty label', () => {
    expect(() => planEnsure({ kind: 'project' as never, identifiers: [], label: 'x' }, 'crm')).toThrow(/person, organisation, deal/)
    expect(() => planEnsure({ kind: 'person', identifiers: [{ kind: 'domain', value: 'acme.test' }], label: 'x' }, 'crm')).toThrow(/A domain keys an organisation, not a person/)
    expect(() => planEnsure({ kind: 'person', identifiers: [], label: 'x' }, 'crm')).toThrow(/at least one identifier/)
    expect(() => planEnsure({ kind: 'person', identifiers: [{ kind: 'email', value: 'a@acme.test' }], label: 'x', ref: 'r' }, 'crm')).toThrow(/for a deal only/)
    expect(() => planEnsure({ kind: 'person', identifiers: [{ kind: 'email', value: 'not-an-address' }], label: 'x' }, 'crm')).toThrow(/not an email address/)
    expect(() => planEnsure({ kind: 'person', identifiers: [{ kind: 'email', value: 'a@acme.test' }], label: '  ' }, 'crm')).toThrow(/label/)
    expect(() => planEnsure({ kind: 'person', identifiers: [{ kind: 'email', value: 'a@acme.test' }], label: '—' }, 'crm')).toThrow(/no letters or digits/)
  })
})

describe('ensureEntity', () => {
  it('creates a person keyed by every address (as the module, on the person’s word), named by its label; again finds it without a model call', async () => {
    const m = memory()
    const input = { kind: 'person' as const, identifiers: [{ kind: 'email' as const, value: 'zoe@acme.test' }, { kind: 'email' as const, value: 'Bob@Acme.test' }], label: 'Bob Stone' }
    const first = await ensureEntity(m.deps, input, crm)
    expect(first).toMatchObject({ kind: 'person', label: 'Bob Stone', memberUserId: null })
    expect(first.identifiers).toEqual([
      expect.objectContaining({ kind: 'email', value: 'bob@acme.test', source: 'module:crm', addedBy: 'ana' }),
      expect.objectContaining({ kind: 'email', value: 'zoe@acme.test', source: 'module:crm', addedBy: 'ana' }),
    ])
    expect(m.state().entities).toEqual([expect.objectContaining({ id: first.id, canonicalKey: 'email:bob@acme.test', embedding: [9] })])
    expect(m.state().aliases).toEqual([{ entityId: first.id, kind: 'person', key: 'bob stone' }])
    expect(m.state().logs.map((l) => l.method)).toEqual(['new'])

    expect(await ensureEntity(m.deps, { ...input, label: 'Robert Stone' }, crm)).toEqual(first)
    expect(m.embed).toHaveBeenCalledTimes(1)
    expect(m.state().entities).toHaveLength(1)
    expect(m.state().logs.map((l) => l.method)).toEqual(['new', 'identifier'])
  })

  it('finds the entity one identifier keys, attaches the others, keeps its label', async () => {
    const m = memory()
    const acme = m.seed({ kind: 'organisation', label: 'ACME GmbH', ids: [['domain', 'acme.de']] })
    const out = await ensureEntity(m.deps, { kind: 'organisation', identifiers: [{ kind: 'domain', value: 'acme.de' }, { kind: 'domain', value: 'www.acme.com' }], label: 'Acme' }, crm)
    expect(out).toMatchObject({ id: acme.id, label: 'ACME GmbH' })
    expect(out.identifiers.map((i) => [i.value, i.source])).toEqual([
      ['acme.com', 'module:crm'],
      ['acme.de', 'intake'],
    ])
    expect(m.embed).not.toHaveBeenCalled()
  })

  it('identifiers on two entities: a typed conflict naming both, and nothing changes', async () => {
    const m = memory()
    const a = m.seed({ kind: 'person', label: 'Bob', ids: [['email', 'bob@acme.test']] })
    const b = m.seed({ kind: 'person', label: 'Robert', ids: [['email', 'robert@acme.test']] })
    const err = await ensureEntity(m.deps, { kind: 'person', identifiers: [{ kind: 'email', value: 'bob@acme.test' }, { kind: 'email', value: 'robert@acme.test' }, { kind: 'email', value: 'new@acme.test' }], label: 'Bob' }, crm).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BrainEntityConflictError)
    expect(isBrainEntityConflict(err)).toBe(true)
    expect((err as BrainEntityConflictError).code).toBe('identifier_conflict')
    expect((err as BrainEntityConflictError).holders).toEqual([
      { kind: 'email', value: 'bob@acme.test', entityId: a.id, label: 'Bob' },
      { kind: 'email', value: 'robert@acme.test', entityId: b.id, label: 'Robert' },
    ])
    expect(m.state().identifiers.has('email:new@acme.test')).toBe(false)
    expect(m.state().entities).toHaveLength(2)
  })

  it('a member’s sign-in address is the member’s entity (created on first sight), never a second person', async () => {
    const m = memory([{ userId: 'u1', name: 'Ana Ruiz', email: 'ana@kindred.test' }])
    const out = await ensureEntity(m.deps, { kind: 'person', identifiers: [{ kind: 'email', value: 'Ana@Kindred.test' }, { kind: 'email', value: 'ana.ruiz@kindred.test' }], label: 'Ana R.' }, crm)
    expect(out).toMatchObject({ label: 'Ana Ruiz', memberUserId: 'u1' })
    expect(out.identifiers.map((i) => [i.value, i.source])).toEqual([
      ['ana.ruiz@kindred.test', 'module:crm'],
      ['ana@kindred.test', 'member'],
    ])
    expect(m.state().entities).toHaveLength(1)
  })

  it('a deal: created under module:<id>:<ref>, found by it again', async () => {
    const m = memory()
    const deal = await ensureEntity(m.deps, { kind: 'deal', identifiers: [], label: 'Acme renewal', ref: 'rec-42' }, crm)
    expect(deal).toMatchObject({ kind: 'deal', label: 'Acme renewal', identifiers: [] })
    expect(m.state().entities[0]).toMatchObject({ canonicalKey: 'module:crm:rec-42' })
    expect(await ensureEntity(m.deps, { kind: 'deal', identifiers: [], label: 'Acme renewal 2027', ref: 'rec-42' }, crm)).toEqual(deal)
    expect(m.state().logs.map((l) => l.method)).toEqual(['new', 'key'])
    // Another module's ref is another deal.
    expect((await ensureEntity(m.deps, { kind: 'deal', identifiers: [], label: 'Acme renewal', ref: 'rec-42' }, { moduleId: 'sales', by: null })).id).not.toBe(deal.id)
  })

  it('a claim lost to a concurrent writer rolls the attempt back and repeats it: the identifier’s holder is the answer', async () => {
    const m = memory()
    const other = m.seed({ kind: 'person', label: 'Zoe (from mail)' })
    let raced = false
    m.onClaim((kind, value) => {
      if (raced || value !== 'zoe@acme.test') return
      raced = true
      m.elsewhere(() => m.keep(other.id, kind as 'email', value, 'intake', null))
    })
    const out = await ensureEntity(m.deps, { kind: 'person', identifiers: [{ kind: 'email', value: 'bob@acme.test' }, { kind: 'email', value: 'zoe@acme.test' }], label: 'Bob' }, crm)
    expect(out.id).toBe(other.id)
    expect(out.identifiers.map((i) => i.value)).toEqual(['bob@acme.test', 'zoe@acme.test'])
    // The first attempt's new entity was rolled back with its claim.
    expect(m.state().entities.map((e) => e.id)).toEqual([other.id])
  })

  it('a race that keeps repeating fails loud after the attempts, changing nothing', async () => {
    const m = memory()
    // Every claim is lost to a writer that is gone again by the next read (its write rolled back too).
    m.onClaim((kind, value) => m.keep(m.seed({ kind: 'person', label: 'taker' }).id, kind as 'email', value, 'intake', null))
    const calls = vi.spyOn(m.deps, 'transaction')
    await expect(ensureEntity(m.deps, { kind: 'person', identifiers: [{ kind: 'email', value: 'bob@acme.test' }], label: 'Bob' }, crm)).rejects.toThrow(/kept being claimed/)
    expect(calls).toHaveBeenCalledTimes(ENSURE_ATTEMPTS)
    expect(m.state().entities).toEqual([])
  })
})
