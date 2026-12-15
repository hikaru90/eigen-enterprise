import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createBrainIntakeTools } from './brain-intake-tools'
import { BRAIN_INTAKE_TOOL_NAMES, memoryManifest } from './manifest'

/** brain.intake_backfill / brain.intake_status (plan/phase-brain-wiki.md W1): admin tools in Memory's brain namespace. */
describe('brain intake tools', () => {
  const ctx = {} as ToolContext
  const tools = createBrainIntakeTools({
    backfill: async () => ({ modules: { memory: { documents: 2, projects: 1 }, website: { pages: 3 } } }),
    status: async () => [
      { sourceModule: 'memory', sourceKind: 'document', items: 2, deleted: 0, consumers: { graph: { pending: 2, processed: 0, failed: 0 }, wiki: { pending: 2, processed: 0, failed: 0 } } },
    ],
    rates: async () => [
      { consumer: 'graph', passes: 3, itemsPerPass: 38.3, itemsPerMinute: 21.5, concurrency: 4, lastPassAt: '2026-12-04T10:00:00.000Z', lastStoppedBy: 'rate_limited', lastReleased: 12 },
    ],
    failures: async (opts) => [
      { consumer: opts.consumer ?? 'graph', sourceModule: 'drive', sourceKind: 'file', sourceId: 'f1', ref: '/drive/file/f1', version: 3, attempts: 1, retrying: true, error: `limit ${opts.limit}`, failedAt: '2026-12-03T22:10:44.000Z' },
    ],
    retry: async (opts) => (opts.consumer === 'wiki' ? 5 : 83),
    graphRebuild: async () => ({ contents: 40, entities: 12 }),
  })
  const byName = new Map(tools.map((t) => [t.name, t]))

  it('declares exactly the manifest’s brain tools, admin only', () => {
    expect(tools.map((t) => t.name)).toEqual([...BRAIN_INTAKE_TOOL_NAMES])
    for (const name of BRAIN_INTAKE_TOOL_NAMES) expect(memoryManifest.tools).toContain(name)
    for (const t of tools) {
      expect(t.module).toBe('memory')
      expect(t.permission.roles).toEqual(['admin'])
    }
    expect(byName.get('brain.intake_backfill')!.auditClass).toBe('mutate')
    expect(byName.get('brain.intake_status')!.auditClass).toBe('read')
    expect(byName.get('brain.intake_failures')!.auditClass).toBe('read')
    expect(byName.get('brain.intake_retry')!.auditClass).toBe('mutate')
    expect(byName.get('brain.graph_rebuild')!.auditClass).toBe('mutate')
    expect(byName.get('brain.graph_rebuild')!.approvalAlways).toBe(true)
  })

  // Company import (wish 29a13de3): the AGE projection is rebuilt from the tables; also an admin repair.
  it('graph_rebuild rebuilds the projection and says how many contents and entities it projected', async () => {
    const tool = byName.get('brain.graph_rebuild')!
    expect(await tool.handler(ctx, {})).toEqual({ contents: 40, entities: 12 })
    await expect(tool.handler(ctx, { force: true })).rejects.toThrow()
  })

  // Owner, 2026-12-04: "Retry failed items" in Company brain › Settings.
  it('retry queues failed items again, one compiler or both, and says how many', async () => {
    const tool = byName.get('brain.intake_retry')!
    expect(await tool.handler(ctx, {})).toEqual({ requeued: 83 })
    expect(await tool.handler(ctx, { consumer: 'wiki' })).toEqual({ requeued: 5 })
    await expect(tool.handler(ctx, { consumer: 'other' })).rejects.toThrow()
  })

  // Live, 2026-12-03: failures were only counts; their reason was only in the server logs.
  it('failures lists the failed items with their reason, one compiler or both, 50 by default', async () => {
    const tool = byName.get('brain.intake_failures')!
    expect(await tool.handler(ctx, {})).toMatchObject({ items: [{ consumer: 'graph', ref: '/drive/file/f1', error: 'limit 50', retrying: true }] })
    expect(await tool.handler(ctx, { consumer: 'wiki', limit: 5 })).toMatchObject({ items: [{ consumer: 'wiki', error: 'limit 5' }] })
    await expect(tool.handler(ctx, { consumer: 'other' })).rejects.toThrow()
    await expect(tool.handler(ctx, { limit: 0 })).rejects.toThrow()
  })

  it('backfill returns what each module reported; status the counts per module, kind and consumer', async () => {
    expect(await byName.get('brain.intake_backfill')!.handler(ctx, {})).toEqual({ modules: { memory: { documents: 2, projects: 1 }, website: { pages: 3 } } })
    expect(await byName.get('brain.intake_status')!.handler(ctx, {})).toMatchObject({
      rows: [{ sourceModule: 'memory', items: 2 }],
      rates: [{ consumer: 'graph', itemsPerPass: 38.3, itemsPerMinute: 21.5, lastStoppedBy: 'rate_limited', lastReleased: 12 }],
    })
  })

  it('refuses unknown input', async () => {
    await expect(byName.get('brain.intake_status')!.handler(ctx, { x: 1 })).rejects.toThrow()
  })
})
