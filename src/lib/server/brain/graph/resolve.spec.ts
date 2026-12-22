import { describe, expect, it, vi } from 'vitest'
import { ENTITY_SAME_SURE, resolveAddress, resolveMention, type GraphEntity, type Member, type ResolverDeps, type ResolverStore } from './resolve'

function memoryStore(members: Member[] = []) {
  const entities: Array<GraphEntity & { embedding: number[] | null }> = []
  const aliases: Array<{ entityId: string; kind: string; key: string }> = []
  const logs: Array<{ method: string; entityId: string; decisionIds: string[] }> = []
  /** `<kind>:<value>` → entity id (unique, like the table). */
  const identifiers = new Map<string, string>()
  let n = 0
  const store: ResolverStore & { entities: typeof entities; logs: typeof logs; identifiers: typeof identifiers } = {
    entities,
    logs,
    identifiers,
    entityByIdentifier: async (kind, value) => entities.find((e) => e.id === identifiers.get(`${kind}:${value}`)) ?? null,
    claimIdentifier: async (entityId, kind, value) => {
      const held = identifiers.get(`${kind}:${value}`)
      if (held) return { holderId: held, attached: false }
      identifiers.set(`${kind}:${value}`, entityId)
      return { holderId: entityId, attached: true }
    },
    memberById: async (id) => members.find((m) => m.userId === id) ?? null,
    memberByEmail: async (e) => members.find((m) => m.email === e) ?? null,
    entityOfMember: async (id) => entities.find((e) => e.memberUserId === id) ?? null,
    entityByKey: async (kind, key) => entities.find((e) => e.kind === kind && e.canonicalKey === key) ?? null,
    entityByAlias: async (kind, key) => {
      const a = aliases.find((x) => x.kind === kind && x.key === key)
      return a ? entities.find((e) => e.id === a.entityId) ?? null : null
    },
    membersWithoutEntity: async () => members.filter((m) => !entities.some((e) => e.memberUserId === m.userId)),
    nearestMemberEntities: async (_emb, limit) => entities.filter((e) => e.memberUserId).slice(0, limit),
    nearestEntities: async (kinds, emb) => entities.filter((e) => kinds.includes(e.kind) && !e.memberUserId && e.embedding && e.embedding[0] === emb[0]),
    aliasesOf: async (id) => aliases.filter((a) => a.entityId === id).map((a) => a.key),
    createEntity: async (e) => {
      const row = { id: `e${++n}`, ...e }
      entities.push(row)
      return row
    },
    addAlias: async (entityId, kind, key) => {
      if (!aliases.some((a) => a.kind === kind && a.key === key)) aliases.push({ entityId, kind, key })
    },
    log: async (row) => {
      logs.push(row)
    },
  }
  return store
}

const ctx = { itemId: 'item1', context: 'ctx' }

describe('resolveMention', () => {
  it('a member resolves by user id or email before any model', async () => {
    const store = memoryStore([{ userId: 'u1', name: 'Ana Ruiz', email: 'ana@x.io' }])
    const same = vi.fn()
    const deps: ResolverDeps = { store, embed: async () => [1], same }
    const a = await resolveMention(deps, { name: 'Ana', kind: 'person', email: 'ana@x.io' }, ctx)
    const b = await resolveMention(deps, { name: 'Ana Ruiz', kind: 'person', userId: 'u1' }, ctx)
    expect(a.method).toBe('member')
    expect(b.entity.id).toBe(a.entity.id)
    expect(a.entity.memberUserId).toBe('u1')
    expect(same).not.toHaveBeenCalled()
    // Her name is now an alias: a plain mention resolves without a model too.
    expect((await resolveMention(deps, { name: 'ana ruiz', kind: 'person' }, ctx)).method).toBe('alias')
  })

  it('key, then alias, then Clef over near candidates; all different → new', async () => {
    const store = memoryStore()
    const same = vi.fn(async () => ({ choice: 'different' as const, confidence: 0.97, decisionId: 'd1' }))
    const deps: ResolverDeps = { store, embed: async () => [7], same }
    const first = await resolveMention(deps, { name: 'Project Orion', kind: 'project' }, ctx)
    expect(first.method).toBe('new')
    expect((await resolveMention(deps, { name: 'project  ORION', kind: 'project' }, ctx)).method).toBe('key')
    const second = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    expect(same).toHaveBeenCalledTimes(1)
    expect(second.method).toBe('new')
    expect(store.logs.at(-1)!.decisionIds).toEqual(['d1'])
  })

  it('Clef same → the candidate, with the name as its alias', async () => {
    const store = memoryStore()
    const deps: ResolverDeps = { store, embed: async () => [7], same: async () => ({ choice: 'same', confidence: 0.97, decisionId: 'd2' }) }
    const orion = await resolveMention(deps, { name: 'Project Orion', kind: 'project' }, ctx)
    const short = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    expect(short).toEqual({ entity: orion.entity, method: 'jev_same' })
    expect((await resolveMention(deps, { name: 'orion', kind: 'project' }, ctx)).method).toBe('alias')
  })

  it('unrelated kinds never mix: a person and a project of one name are two entities, no model asked', async () => {
    const store = memoryStore()
    const same = vi.fn()
    const deps: ResolverDeps = { store, embed: async () => [1], same }
    const p = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    const q = await resolveMention(deps, { name: 'Orion', kind: 'person' }, ctx)
    expect(p.entity.id).not.toBe(q.entity.id)
    expect(same).not.toHaveBeenCalled()
  })

  it('compatible kinds: a product is a candidate for an organisation mention, and Clef decides', async () => {
    const store = memoryStore()
    const same = vi.fn(async () => ({ choice: 'same' as const, confidence: 0.97, decisionId: 'd3' }))
    const deps: ResolverDeps = { store, embed: async () => [1], same }
    const product = await resolveMention(deps, { name: 'eigenEnterprise', kind: 'product' }, ctx)
    const org = await resolveMention(deps, { name: 'eigenEnterprise', kind: 'organisation' }, ctx)
    expect(org).toEqual({ entity: product.entity, method: 'jev_same' })
    expect(same).toHaveBeenCalledTimes(1)
    // Filed as an organisation alias: the next organisation mention needs no model.
    expect((await resolveMention(deps, { name: 'eigenEnterprise', kind: 'organisation' }, ctx)).method).toBe('alias')
  })

  it('compatible kinds, Clef different → a new entity of the mention kind', async () => {
    const store = memoryStore()
    const deps: ResolverDeps = { store, embed: async () => [1], same: async () => ({ choice: 'different', confidence: 0.97, decisionId: 'd4' }) }
    const product = await resolveMention(deps, { name: 'Orion', kind: 'product' }, ctx)
    const project = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    expect(project.method).toBe('new')
    expect(project.entity.id).not.toBe(product.entity.id)
    expect(project.entity.kind).toBe('project')
  })

  it('members are candidates for a person named without an email; Clef decides same', async () => {
    const store = memoryStore([
      { userId: 'u1', name: 'Alex Bückner', email: 'alex@x.io' },
      { userId: 'u2', name: 'Ony Yan', email: 'ony@x.io' },
    ])
    const same = vi.fn(async (_m: unknown, c: GraphEntity) => ({ choice: c.memberUserId === 'u2' ? ('same' as const) : ('different' as const), confidence: 0.97, decisionId: `d-${c.id}` }))
    const deps: ResolverDeps = { store, embed: async () => [9], same }
    const r = await resolveMention(deps, { name: 'Ony', kind: 'person' }, ctx)
    expect(r.method).toBe('jev_same')
    expect(r.entity.memberUserId).toBe('u2')
    expect(same).toHaveBeenCalledTimes(2)
    expect((await resolveMention(deps, { name: 'Ony', kind: 'person' }, ctx)).entity.memberUserId).toBe('u2')
  })

  // Prod 2026-12-04: Clef's unsure `same` glued "Bengt", "Marion", "Martin Mai" … onto the owner's
  // member entity as aliases, and every later mention of them landed there.
  it('an unsure Clef `same` attaches nothing: no alias, no member — a new entity', async () => {
    const store = memoryStore([{ userId: 'u1', name: 'Alex Bückner', email: 'alex@x.io' }])
    const same = vi.fn(async () => ({ choice: 'same' as const, confidence: ENTITY_SAME_SURE - 0.01, decisionId: 'd6' }))
    const deps: ResolverDeps = { store, embed: async () => [9], same }
    const r = await resolveMention(deps, { name: 'Bengt', kind: 'person' }, ctx)
    expect(r.method).toBe('new')
    expect(r.entity.memberUserId).toBeNull()
    expect(r.entity.label).toBe('Bengt')
    expect(store.logs.at(-1)!.decisionIds).toEqual(['d6'])
    // The name is no alias of the member: the next "Bengt" finds the new entity by key, no model.
    same.mockClear()
    expect((await resolveMention(deps, { name: 'Bengt', kind: 'person' }, ctx)).entity.id).toBe(r.entity.id)
    expect(same).not.toHaveBeenCalled()
  })

  it('unsure on the first candidate, sure on the next → the sure one', async () => {
    const store = memoryStore([
      { userId: 'u1', name: 'Alex Bückner', email: 'alex@x.io' },
      { userId: 'u2', name: 'Ony Yan', email: 'ony@x.io' },
    ])
    const same = vi.fn(async (_m: unknown, c: GraphEntity) => ({
      choice: 'same' as const,
      confidence: c.memberUserId === 'u2' ? ENTITY_SAME_SURE : 0.6,
      decisionId: `d-${c.id}`,
    }))
    const r = await resolveMention({ store, embed: async () => [9], same }, { name: 'Ony', kind: 'person' }, ctx)
    expect(r.method).toBe('jev_same')
    expect(r.entity.memberUserId).toBe('u2')
  })

  it('a person’s or judge’s `same` (no Clef confidence) is taken as given', async () => {
    const store = memoryStore([{ userId: 'u1', name: 'Alex Bückner', email: 'alex@x.io' }])
    const deps: ResolverDeps = { store, embed: async () => [9], same: async () => ({ choice: 'same', confidence: null, decisionId: 'd7' }) }
    expect((await resolveMention(deps, { name: 'Alex', kind: 'person' }, ctx)).entity.memberUserId).toBe('u1')
  })

  it('no member is the person → a new non-member entity', async () => {
    const store = memoryStore([{ userId: 'u1', name: 'Alex Bückner', email: 'alex@x.io' }])
    const deps: ResolverDeps = { store, embed: async () => [9], same: async () => ({ choice: 'different', confidence: 0.97, decisionId: 'd5' }) }
    const r = await resolveMention(deps, { name: 'Maria', kind: 'person' }, ctx)
    expect(r.method).toBe('new')
    expect(r.entity.memberUserId).toBeNull()
  })

  it('a member entity is keyed by the member’s own address (structure)', async () => {
    const store = memoryStore([{ userId: 'u1', name: 'Ana Ruiz', email: 'ana@x.io' }])
    const r = await resolveMention({ store, embed: async () => [1], same: vi.fn() }, { name: 'Ana', kind: 'person', userId: 'u1' }, ctx)
    expect(store.identifiers.get('email:ana@x.io')).toBe(r.entity.id)
  })

  it('an address an entity is keyed by finds it before any name or model; the name does not become an alias (shared inboxes)', async () => {
    const store = memoryStore()
    const same = vi.fn(async () => ({ choice: 'different' as const, confidence: 0.97, decisionId: 'dm' }))
    const deps: ResolverDeps = { store, embed: async () => [3], same }
    const jane = await store.createEntity({ kind: 'person', canonicalKey: 'jane doe', label: 'Jane Doe', embedding: [3], memberUserId: null })
    store.identifiers.set('email:jane@acme.com', jane.id)
    const r = await resolveMention(deps, { name: 'J. Doe', kind: 'person', email: 'JANE@acme.com' }, ctx)
    expect(r).toEqual({ entity: jane, method: 'identifier' })
    expect(same).not.toHaveBeenCalled()
    expect(store.logs.at(-1)).toMatchObject({ method: 'identifier', entityId: jane.id })
    expect(await store.aliasesOf(jane.id)).toEqual([])
    // A copied address that is no address is no key: the name resolves as any other.
    expect((await resolveMention(deps, { name: 'Max', kind: 'person', email: 'max at acme' }, ctx)).method).toBe('new')
  })

  it('a copied address never keys anything: only structured hints attach (resolveAddress)', async () => {
    const store = memoryStore()
    await resolveMention({ store, embed: async () => [3], same: vi.fn() }, { name: 'Max', kind: 'person', email: 'max@acme.com' }, ctx)
    expect(store.identifiers.size).toBe(0)
  })

  describe('resolveAddress (structured address hints)', () => {
    const different = async () => ({ choice: 'different' as const, confidence: 0.97, decisionId: 'dx' })

    it('a member’s address resolves to the member, by structure', async () => {
      const store = memoryStore([{ userId: 'u1', name: 'Ana Ruiz', email: 'ana@x.io' }])
      const r = await resolveAddress({ store, embed: async () => [1], same: vi.fn() }, { address: ' Ana@X.io ' }, ctx)
      expect(r).toMatchObject({ method: 'member', entity: { memberUserId: 'u1' } })
    })

    it('a named unknown address resolves the name and keys the result by the address; the next sight needs no model', async () => {
      const store = memoryStore()
      const same = vi.fn(different)
      const deps: ResolverDeps = { store, embed: async () => [4], same }
      const r = await resolveAddress(deps, { address: 'Jane.Doe@Acme.com', name: 'Jane Doe' }, ctx)
      expect(r).toMatchObject({ method: 'new', entity: { label: 'Jane Doe', memberUserId: null } })
      expect(store.identifiers.get('email:jane.doe@acme.com')).toBe(r!.entity.id)
      same.mockClear()
      const again = await resolveAddress(deps, { address: 'jane.doe@acme.com', name: 'Jane' }, ctx)
      expect(again).toEqual({ entity: r!.entity, method: 'identifier' })
      expect(same).not.toHaveBeenCalled()
      expect(store.logs.at(-1)).toMatchObject({ method: 'identifier', entityId: r!.entity.id })
    })

    it('an unknown address without a name links and creates no one', async () => {
      const store = memoryStore()
      const embed = vi.fn(async () => [5])
      expect(await resolveAddress({ store, embed, same: vi.fn() }, { address: 'news@shop.example' }, ctx)).toBeNull()
      expect(await resolveAddress({ store, embed, same: vi.fn() }, { address: 'x@shop.example', name: ' – ' }, ctx)).toBeNull()
      expect(store.entities).toEqual([])
      expect(embed).not.toHaveBeenCalled()
    })

    it('a parallel compile keyed the address first: its entity is the one', async () => {
      const store = memoryStore()
      const other = await store.createEntity({ kind: 'person', canonicalKey: 'j doe', label: 'J Doe', embedding: [8], memberUserId: null })
      const claim = store.claimIdentifier
      let first = true
      store.claimIdentifier = async (entityId, kind, value, source) => {
        if (first) {
          first = false
          store.identifiers.set(`${kind}:${value}`, other.id)
        }
        return claim(entityId, kind, value, source)
      }
      const r = await resolveAddress({ store, embed: async () => [4], same: different }, { address: 'jd@acme.com', name: 'Jane Doe' }, ctx)
      expect(r).toEqual({ entity: other, method: 'identifier' })
    })

    it('a malformed address fails loud (the intake schema refuses it at the door)', async () => {
      await expect(resolveAddress({ store: memoryStore(), embed: async () => [1], same: vi.fn() }, { address: 'not an address', name: 'X' }, ctx)).rejects.toThrow(/not an email address/)
    })
  })
})
