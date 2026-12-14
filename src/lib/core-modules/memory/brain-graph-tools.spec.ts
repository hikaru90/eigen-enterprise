import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { BRAIN_PRIVACY_OFF } from '$lib/server/privacy/brain'
import { createBrainGraphTools } from './brain-graph-tools'
import { BRAIN_GRAPH_TOOL_NAMES, memoryManifest } from './manifest'

/** The company graph's tools (plan/phase-brain-wiki.md W2): member reads as the caller, an admin merge. */
describe('brain graph tools', () => {
  const ctx = {
    principal: { id: 'u1', kind: 'human', roles: ['member'] },
    requestId: 'r',
  } as ToolContext
  const search = vi.fn(async () => [])
  const list = vi.fn(async () => [])
  const get = vi.fn(async () => null)
  const merge = vi.fn(async () => ({ from: 'a', into: 'b', movedMentions: 0, movedActivity: 0 }))
  const tools = createBrainGraphTools({ search, list, get, merge, privacy: async () => BRAIN_PRIVACY_OFF })
  const byName = new Map(tools.map((t) => [t.name, t]))

  it('declares exactly the manifest’s graph tools: reads for members, merge for admins', () => {
    expect(tools.map((t) => t.name)).toEqual([...BRAIN_GRAPH_TOOL_NAMES])
    for (const name of BRAIN_GRAPH_TOOL_NAMES) expect(memoryManifest.tools).toContain(name)
    for (const name of ['brain.search', 'brain.entity_list', 'brain.entity_get']) {
      expect(byName.get(name)!.permission.roles).toContain('member')
      expect(byName.get(name)!.auditClass).toBe('read')
    }
    expect(byName.get('brain.entity_merge')!.permission.roles).toEqual(['admin'])
    expect(byName.get('brain.entity_merge')!.auditClass).toBe('mutate')
  })

  it('reads run as the caller', async () => {
    await byName.get('brain.search')!.handler(ctx, { query: 'pricing' })
    expect(search).toHaveBeenCalledWith('u1', 'pricing', 10)
    await byName.get('brain.entity_list')!.handler(ctx, { kind: 'project' })
    expect(list).toHaveBeenCalledWith('u1', { kind: 'project', limit: 50 })
  })

  it('refuses an off-catalog kind, an unknown entity and unknown input', async () => {
    await expect(byName.get('brain.entity_list')!.handler(ctx, { kind: 'city' })).rejects.toThrow()
    await expect(
      byName.get('brain.entity_get')!.handler(ctx, { id: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toThrow(/No company-brain entity/)
    await expect(
      byName.get('brain.search')!.handler(ctx, { query: 'x', extra: 1 }),
    ).rejects.toThrow()
  })

  it('the dedupe tools are the admin’s: status, suggestions (waiting pairs) and an answer as the caller', async () => {
    const pair = {
      id: 'p',
      entityA: 'a',
      entityB: 'b',
      aLabel: 'Ann',
      bLabel: 'Ann K',
      kind: 'person' as const,
      distance: 0.1,
      status: 'waiting' as const,
      decisionId: 'q',
      decidedBy: null,
      mergedInto: null,
      updatedAt: new Date('2026-12-04T00:00:00Z'),
    }
    const dedupeCounts = vi.fn(async () => ({ merged: 2, different: 1, waiting: 1 }))
    const dedupePairs = vi.fn(async () => [pair])
    const dedupeDecide = vi.fn(async () => ({
      status: 'merged' as const,
      mergedInto: 'a',
      gone: false,
    }))
    const t = new Map(
      createBrainGraphTools({ dedupeCounts, dedupePairs, dedupeDecide, privacy: async () => BRAIN_PRIVACY_OFF }).map((x) => [x.name, x]),
    )
    for (const name of ['brain.dedupe_status', 'brain.dedupe_suggestions', 'brain.dedupe_decide'])
      expect(t.get(name)!.permission.roles).toEqual(['admin'])
    expect(t.get('brain.dedupe_decide')!.auditClass).toBe('mutate')
    expect(await t.get('brain.dedupe_status')!.handler(ctx, {})).toMatchObject({
      counts: { merged: 2 },
      recent: [{ id: 'p', a: { label: 'Ann' } }],
    })
    await t.get('brain.dedupe_suggestions')!.handler(ctx, {})
    expect(dedupePairs).toHaveBeenLastCalledWith('waiting', 50)
    const id = '00000000-0000-4000-8000-000000000001'
    expect(
      await t.get('brain.dedupe_decide')!.handler(ctx, { pairId: id, choice: 'same' }),
    ).toEqual({ status: 'merged', mergedInto: 'a', gone: false })
    expect(dedupeDecide).toHaveBeenCalledWith(id, 'same', 'u1')
    await expect(
      t.get('brain.dedupe_decide')!.handler(ctx, { pairId: id, choice: 'unsure' }),
    ).rejects.toThrow()
  })

  it('removing a wrong name from an entity is the admin’s', async () => {
    const removeAlias = vi.fn(async (entityId: string, alias: string) => ({ entityId, alias, requeuedItems: 2 }))
    const t = createBrainGraphTools({ removeAlias }).find((x) => x.name === 'brain.entity_alias_remove')!
    expect(t.permission.roles).toEqual(['admin'])
    expect(t.auditClass).toBe('mutate')
    const id = '00000000-0000-4000-8000-000000000002'
    expect(await t.handler(ctx, { entityId: id, alias: ' Bengt ' })).toEqual({ entityId: id, alias: 'Bengt', requeuedItems: 2 })
    expect(removeAlias).toHaveBeenCalledWith(id, 'Bengt')
    await expect(t.handler(ctx, { entityId: id, alias: '' })).rejects.toThrow()
    await expect(t.handler(ctx, { entityId: 'nope', alias: 'Bengt' })).rejects.toThrow()
  })

  // CRM groundwork (plan/phase-crm.md C0): the entity a domain or address keys, and keying one.
  it('identifiers: a member reads the entity a domain or address keys, and adds or removes one on their word', async () => {
    const ref = { id: 'e1', kind: 'organisation', label: 'Acme', memberUserId: null, mentions: 3, identifiers: [] }
    const byIdentifier = vi.fn(async () => ref)
    const identifier = { kind: 'domain' as const, value: 'acme.com', source: 'person', addedBy: 'u1', createdAt: '2026-12-14T00:00:00.000Z' }
    const addIdentifier = vi.fn(async () => identifier)
    const removeIdentifier = vi.fn(async (entityId: string, kind: 'domain' | 'email', value: string) => ({ entityId, kind, value }))
    const t = new Map(createBrainGraphTools({ byIdentifier, addIdentifier, removeIdentifier }).map((x) => [x.name, x]))
    expect(t.get('brain.entity_by_identifier')!.auditClass).toBe('read')
    for (const name of ['brain.entity_by_identifier', 'brain.entity_identifier_add', 'brain.entity_identifier_remove'])
      expect(t.get(name)!.permission.roles).toContain('member')
    expect(t.get('brain.entity_identifier_add')!.auditClass).toBe('mutate')
    expect(t.get('brain.entity_identifier_remove')!.auditClass).toBe('mutate')

    expect(await t.get('brain.entity_by_identifier')!.handler(ctx, { kind: 'domain', value: ' www.acme.com ' })).toEqual({ entity: ref })
    expect(byIdentifier).toHaveBeenCalledWith('u1', 'domain', 'www.acme.com')
    const id = '00000000-0000-4000-8000-000000000003'
    expect(await t.get('brain.entity_identifier_add')!.handler(ctx, { entityId: id, kind: 'domain', value: 'acme.com' })).toEqual({ identifier })
    expect(addIdentifier).toHaveBeenCalledWith(id, 'domain', 'acme.com', 'u1')
    expect(await t.get('brain.entity_identifier_remove')!.handler(ctx, { entityId: id, kind: 'email', value: 'jane@acme.com' })).toEqual({ entityId: id, kind: 'email', value: 'jane@acme.com' })
    await expect(t.get('brain.entity_by_identifier')!.handler(ctx, { kind: 'phone', value: '123' })).rejects.toThrow()
    await expect(t.get('brain.entity_identifier_add')!.handler(ctx, { entityId: 'nope', kind: 'domain', value: 'acme.com' })).rejects.toThrow()
    await expect(t.get('brain.entity_identifier_add')!.handler(ctx, { entityId: id, kind: 'domain', value: '' })).rejects.toThrow()
  })
})
