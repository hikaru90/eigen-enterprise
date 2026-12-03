import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createBrainGraphTools } from './brain-graph-tools'
import { BRAIN_GRAPH_TOOL_NAMES, memoryManifest } from './manifest'

/** The company graph's tools (plan/phase-brain-wiki.md W2): member reads as the caller, an admin merge. */
describe('brain graph tools', () => {
  const ctx = { principal: { id: 'u1', kind: 'human', roles: ['member'] }, requestId: 'r' } as ToolContext
  const search = vi.fn(async () => [])
  const list = vi.fn(async () => [])
  const get = vi.fn(async () => null)
  const merge = vi.fn(async () => ({ from: 'a', into: 'b', movedMentions: 0, movedActivity: 0 }))
  const tools = createBrainGraphTools({ search, list, get, merge })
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
    await expect(byName.get('brain.entity_get')!.handler(ctx, { id: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/No company-brain entity/)
    await expect(byName.get('brain.search')!.handler(ctx, { query: 'x', extra: 1 })).rejects.toThrow()
  })
})
