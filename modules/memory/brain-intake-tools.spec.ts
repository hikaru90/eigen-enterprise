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
  })

  it('backfill returns what each module reported; status the counts per module, kind and consumer', async () => {
    expect(await byName.get('brain.intake_backfill')!.handler(ctx, {})).toEqual({ modules: { memory: { documents: 2, projects: 1 }, website: { pages: 3 } } })
    expect(await byName.get('brain.intake_status')!.handler(ctx, {})).toMatchObject({ rows: [{ sourceModule: 'memory', items: 2 }] })
  })

  it('refuses unknown input', async () => {
    await expect(byName.get('brain.intake_status')!.handler(ctx, { x: 1 })).rejects.toThrow()
  })
})
