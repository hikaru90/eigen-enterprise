import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { BRAIN_PRIVACY_OFF } from '$lib/server/privacy/brain'
import { createBrainOverviewTools } from './brain-overview-tools'
import { BRAIN_OVERVIEW_TOOL_NAMES, memoryManifest } from './manifest'

/** The Company brain › Overview page's reads (owner, 2026-12-04). */
describe('brain overview tools', () => {
  const ctx = { principal: { id: 'u_bea', kind: 'human', roles: ['member'] } } as unknown as ToolContext
  const calls: unknown[] = []
  const tools = createBrainOverviewTools({
    overview: async () => ({ rows: [], entities: [{ kind: 'project', count: 4, embedded: 4 }], wikiPages: [], wikiEmbeddings: { current: 1, stale: 0, missing: 0 } }),
    graphMap: async (readerId, limit) => {
      calls.push(['graph', readerId, limit])
      return { nodes: [], links: [], totalEntities: 0 }
    },
    embeddingMap: async (readerId) => {
      calls.push(['embedding', readerId])
      return { points: [], totals: { content: 0, wiki: 0, entity: 0 }, method: 'fallback' }
    },
    privacy: async () => BRAIN_PRIVACY_OFF,
  })
  const byName = new Map(tools.map((t) => [t.name, t]))

  it('declares the manifest’s overview tools: the counts for admins, the maps for every member, all reads', () => {
    expect(tools.map((t) => t.name)).toEqual([...BRAIN_OVERVIEW_TOOL_NAMES])
    for (const name of BRAIN_OVERVIEW_TOOL_NAMES) expect(memoryManifest.tools).toContain(name)
    for (const t of tools) expect(t.auditClass).toBe('read')
    expect(byName.get('brain.overview')!.permission.roles).toEqual(['admin'])
    expect(byName.get('brain.graph_map')!.permission.roles).toEqual(['admin', 'member', 'agent'])
    expect(byName.get('brain.embedding_map')!.permission.roles).toEqual(['admin', 'member', 'agent'])
  })

  it('the maps read as the caller; the graph map takes 150 entities by default, at most 300', async () => {
    expect(await byName.get('brain.overview')!.handler(ctx, {})).toMatchObject({ entities: [{ kind: 'project', count: 4 }] })
    await byName.get('brain.graph_map')!.handler(ctx, {})
    await byName.get('brain.graph_map')!.handler(ctx, { limit: 300 })
    await byName.get('brain.embedding_map')!.handler(ctx, {})
    expect(calls).toEqual([
      ['graph', 'u_bea', 150],
      ['graph', 'u_bea', 300],
      ['embedding', 'u_bea'],
    ])
    await expect(byName.get('brain.graph_map')!.handler(ctx, { limit: 301 })).rejects.toThrow()
    await expect(byName.get('brain.overview')!.handler(ctx, { extra: 1 })).rejects.toThrow()
  })
})
