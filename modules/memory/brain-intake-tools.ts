import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import type { BrainIntakeStatusRow } from '$lib/server/brain/intake/types'
import { BRAIN_INTAKE_TOOL_NAMES } from './manifest'

/**
 * The brain intake's admin tools (plan/phase-brain-wiki.md W1). Memory owns the `brain` namespace.
 *
 * - `brain.intake_backfill`: reports everything the modules share with the company once
 *   (idempotent per source version): Memory's own documents and projects, plus every backfill
 *   another module provides (src/lib/server/brain/intake/backfill.ts, e.g. the website's pages).
 * - `brain.intake_status`: counts per module and kind (live and deleted items) and each compiler
 *   queue's pending / processed / failed. Counts only, never titles or text, so it is safe for an
 *   admin to read across audiences.
 */

export { BRAIN_INTAKE_TOOL_NAMES }

export type BackfillResult = { modules: Record<string, Record<string, number>> }

export type BrainIntakeToolDeps = {
  backfill?: () => Promise<BackfillResult>
  status?: () => Promise<BrainIntakeStatusRow[]>
}

async function liveBackfill(): Promise<BackfillResult> {
  const [{ backfillMemory }, { brainBackfills }] = await Promise.all([
    import('./brain-report'),
    import('$lib/server/brain/intake/backfill'),
  ])
  const modules: BackfillResult['modules'] = { memory: await backfillMemory() }
  for (const [moduleId, backfill] of brainBackfills()) modules[moduleId] = await backfill()
  return { modules }
}

async function liveStatus(): Promise<BrainIntakeStatusRow[]> {
  return (await import('$lib/server/brain/intake/port')).brainIntakeStatus()
}

const noInput = z.object({}).strict()

export function createBrainIntakeTools(deps: BrainIntakeToolDeps = {}): ToolDescriptor[] {
  const backfill = deps.backfill ?? liveBackfill
  const status = deps.status ?? liveStatus
  return [
    {
      name: 'brain.intake_backfill',
      module: 'memory',
      summary:
        'Report everything the modules share with the whole company to the company brain once: company-visible Memory documents and projects, published website pages (and every other module’s backfill). Idempotent per source version (repeating it changes nothing new); items no longer shared are reported as deleted. Returns how many reports each module sent per kind.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: noInput,
      activity: () => 'Sent what the company shares to the company brain',
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return backfill()
      },
    },
    {
      name: 'brain.intake_status',
      module: 'memory',
      summary:
        'The company brain’s intake: per reporting module and kind, how many items are live and deleted, and for each compiler (graph, wiki) how many are pending, processed and failed. Counts only.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return { rows: await status() }
      },
    },
  ]
}
