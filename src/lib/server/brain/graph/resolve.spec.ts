import { describe, expect, it, vi } from 'vitest'
import { resolveMention, type GraphEntity, type Member, type ResolverDeps, type ResolverStore } from './resolve'

function memoryStore(members: Member[] = []) {
  const entities: Array<GraphEntity & { embedding: number[] | null }> = []
  const aliases: Array<{ entityId: string; kind: string; key: string }> = []
  const logs: Array<{ method: string; entityId: string; decisionIds: string[] }> = []
  let n = 0
  const store: ResolverStore & { entities: typeof entities; logs: typeof logs } = {
    entities,
    logs,
    memberById: async (id) => members.find((m) => m.userId === id) ?? null,
    memberByEmail: async (e) => members.find((m) => m.email === e) ?? null,
    entityOfMember: async (id) => entities.find((e) => e.memberUserId === id) ?? null,
    entityByKey: async (kind, key) => entities.find((e) => e.kind === kind && e.canonicalKey === key) ?? null,
    entityByAlias: async (kind, key) => {
      const a = aliases.find((x) => x.kind === kind && x.key === key)
      return a ? entities.find((e) => e.id === a.entityId) ?? null : null
    },
    nearestEntities: async (kind, emb) => entities.filter((e) => e.kind === kind && e.embedding && e.embedding[0] === emb[0]),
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

  it('key, then alias, then Jev over near candidates; all different → new', async () => {
    const store = memoryStore()
    const same = vi.fn(async () => ({ choice: 'different' as const, decisionId: 'd1' }))
    const deps: ResolverDeps = { store, embed: async () => [7], same }
    const first = await resolveMention(deps, { name: 'Project Orion', kind: 'project' }, ctx)
    expect(first.method).toBe('new')
    expect((await resolveMention(deps, { name: 'project  ORION', kind: 'project' }, ctx)).method).toBe('key')
    const second = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    expect(same).toHaveBeenCalledTimes(1)
    expect(second.method).toBe('new')
    expect(store.logs.at(-1)!.decisionIds).toEqual(['d1'])
  })

  it('Jev same → the candidate, with the name as its alias', async () => {
    const store = memoryStore()
    const deps: ResolverDeps = { store, embed: async () => [7], same: async () => ({ choice: 'same', decisionId: 'd2' }) }
    const orion = await resolveMention(deps, { name: 'Project Orion', kind: 'project' }, ctx)
    const short = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    expect(short).toEqual({ entity: orion.entity, method: 'jev_same' })
    expect((await resolveMention(deps, { name: 'orion', kind: 'project' }, ctx)).method).toBe('alias')
  })

  it('kinds never mix: the same name of another kind is another entity', async () => {
    const store = memoryStore()
    const deps: ResolverDeps = { store, embed: async () => [1], same: vi.fn() }
    const p = await resolveMention(deps, { name: 'Orion', kind: 'project' }, ctx)
    const q = await resolveMention(deps, { name: 'Orion', kind: 'product' }, ctx)
    expect(p.entity.id).not.toBe(q.entity.id)
  })
})
