import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import { BRAIN_CONSUMERS, type BrainConsumer, type BrainConsumerRate, type BrainFailedItem, type BrainIntakeStatusRow } from '$lib/server/brain/intake/types'
import type { GraphRebuildResult } from '$lib/server/brain/graph/rebuild'
import { BRAIN_INTAKE_TOOL_NAMES } from './manifest'

/**
 * The brain intake's admin tools (plan/phase-brain-wiki.md W1). Memory owns the `brain` namespace.
 *
 * - `brain.intake_backfill`: reports everything the modules share with the company once
 *   (idempotent per source version): Memory's own documents and projects, plus every backfill
 *   another module provides (src/lib/server/brain/intake/backfill.ts, e.g. the website's pages).
 * - `brain.intake_status`: counts per module and kind (live and deleted items) and each compiler
 *   queue's pending / processed / failed, and each compiler's pace (round 6 X7). Counts only, never titles or text, so it is safe for an
 *   admin to read across audiences.
 * - `brain.intake_retry`: queues every failed item again with fresh attempts (owner, 2026-12-04: the
 *   Company brain › Settings button; five failures otherwise end an item's retries for good).
 * - `brain.intake_failures`: the items a compiler failed on, with the reason, attempts and whether it
 *   is still retried (live, 2026-12-03: failures were only counts, their reason only in server logs).
 *   Source, ref and error only, never titles or text, for the same reason.
 * - `brain.graph_rebuild`: rebuilds the company graph's AGE projection (`company_brain`) from the
 *   Postgres rows it projects (brain/graph/rebuild.ts). The company import runs it as its last step;
 *   as a repair it is the button in Company brain › Settings. Waits for a person's approval.
 */

export { BRAIN_INTAKE_TOOL_NAMES }

export type BackfillResult = { modules: Record<string, Record<string, number>> }

export type BrainIntakeToolDeps = {
  backfill?: () => Promise<BackfillResult>
  status?: () => Promise<BrainIntakeStatusRow[]>
  rates?: () => Promise<BrainConsumerRate[]>
  failures?: (opts: { consumer?: BrainConsumer; limit: number }) => Promise<BrainFailedItem[]>
  retry?: (opts: { consumer?: BrainConsumer }) => Promise<number>
  graphRebuild?: () => Promise<GraphRebuildResult>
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

async function liveRates(): Promise<BrainConsumerRate[]> {
  return (await import('$lib/server/brain/intake/port')).brainConsumerRates()
}

async function liveFailures(opts: { consumer?: BrainConsumer; limit: number }): Promise<BrainFailedItem[]> {
  return (await import('$lib/server/brain/intake/port')).brainFailedItems(opts)
}

async function liveRetry(opts: { consumer?: BrainConsumer }): Promise<number> {
  return (await import('$lib/server/brain/intake/port')).brainRequeueFailed(opts)
}

async function liveGraphRebuild(): Promise<GraphRebuildResult> {
  const [{ brainIntakeDb }, { rebuildCompanyBrainGraph }] = await Promise.all([import('$lib/server/brain/intake/port'), import('$lib/server/brain/graph/rebuild')])
  return rebuildCompanyBrainGraph(await brainIntakeDb())
}

const noInput = z.object({}).strict()
const retryInput = z.object({ consumer: z.enum(BRAIN_CONSUMERS).optional() }).strict()
const failuresInput = z.object({ consumer: z.enum(BRAIN_CONSUMERS).optional(), limit: z.number().int().min(1).max(200).optional() }).strict()

export function createBrainIntakeTools(deps: BrainIntakeToolDeps = {}): ToolDescriptor[] {
  const backfill = deps.backfill ?? liveBackfill
  const status = deps.status ?? liveStatus
  const rates = deps.rates ?? liveRates
  const failures = deps.failures ?? liveFailures
  const retry = deps.retry ?? liveRetry
  const graphRebuild = deps.graphRebuild ?? liveGraphRebuild
  return [
    {
      name: 'brain.intake_backfill',
      module: 'memory',
      summary:
        'Report everything the modules share with the whole company to the company brain once: company-visible Memory documents and projects, published website pages (and every other module’s backfill). Idempotent per source version (repeating it changes nothing new); items no longer shared are reported as deleted. Returns how many reports each module sent per kind.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: noInput,
      activity: () => fact('activity_brain_intake_backfill'),
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return backfill()
      },
    },
    {
      name: 'brain.intake_status',
      module: 'memory',
      summary:
        'The company brain’s intake: per reporting module and kind, how many items are live and deleted, and for each compiler (graph, wiki) how many are pending, processed and failed. Counts only. `rates`: each compiler’s pace over its last passes (items per pass, items per minute, items at once) and why its last pass stopped early: `budget` (the AI budget cap), `rate_limited` (the provider), `failure` (an item failed) or null (it ran out of items); `lastReleased` items were handed back to the queue for the next pass.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return { rows: await status(), rates: await rates() }
      },
    },
    {
      name: 'brain.intake_failures',
      module: 'memory',
      summary:
        'The items the company brain’s compilers (graph, wiki) failed on, newest first: source module, kind, id and link, version, attempts, whether it is still retried, and the error. Pass {"consumer": "graph"|"wiki"} for one compiler, {"limit"} (default 50). No titles or text.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: failuresInput,
      handler: async (_ctx, input) => {
        const parsed = failuresInput.parse(input ?? {})
        return { items: await failures({ consumer: parsed.consumer, limit: parsed.limit ?? 50 }) }
      },
    },
    {
      name: 'brain.intake_retry',
      module: 'memory',
      summary:
        'Try the items the company brain’s compilers failed on again: they go back in the queue with fresh attempts (an item that failed five times is otherwise never retried). Pass {"consumer": "graph"|"wiki"} for one compiler. Returns how many were queued again; the next passes take them.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: retryInput,
      activity: () => fact('activity_brain_intake_retry'),
      handler: async (_ctx, input) => {
        const { consumer } = retryInput.parse(input ?? {})
        return { requeued: await retry({ consumer }) }
      },
    },
    {
      name: 'brain.graph_rebuild',
      module: 'memory',
      summary:
        'Rebuild the company graph’s projection (the Apache AGE graph `company_brain`) from the brain’s tables: it is emptied, then every compiled content is projected again with its entities and activity. Idempotent; the tables are not changed. A company import runs it as its last step. Returns how many contents and entities were projected.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      approvalRisk: 'internal',
      approvalAlways: true,
      inputSchema: noInput,
      activity: () => fact('activity_brain_graph_rebuild'),
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return graphRebuild()
      },
    },
  ]
}
