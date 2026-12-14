import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import type { BrainEmbeddingMap, BrainGraphMap, BrainOverview } from '$lib/server/brain/overview'
import { maskEmbeddingMap, maskGraphMap, type BrainPrivacy } from '$lib/server/privacy/brain'
import { BRAIN_OVERVIEW_TOOL_NAMES } from './manifest'

/**
 * The company brain at a glance (owner, 2026-12-04), the Company brain › Overview page's reads:
 *
 * - `brain.overview` (admin): per reporting module and kind, how many items are reported, embedded,
 *   in the graph (entities, mentions, activity) and cited by the wiki (items, pages, citations), and
 *   both compilers' queues; entities and wiki pages per kind. Counts only, across audiences, like
 *   brain.intake_status.
 * - `brain.graph_map` (member): the most mentioned entities and the links between them, for a map.
 * - `brain.embedding_map` (member): items, wiki pages and entities by meaning, laid out in 2D.
 *   Both maps show only what the caller may read. Privacy mode: a hidden member's entity reads
 *   "Hidden person", their person page is not on the map, their names are masked in labels.
 */

export { BRAIN_OVERVIEW_TOOL_NAMES }

export type BrainOverviewToolDeps = {
  overview?: () => Promise<BrainOverview>
  graphMap?: (readerId: string, limit: number) => Promise<BrainGraphMap>
  embeddingMap?: (readerId: string) => Promise<BrainEmbeddingMap>
  /** Privacy mode on the brain's reads, for the caller (live: $lib/server/privacy). */
  privacy?: (readerId: string) => Promise<BrainPrivacy>
}

const live: Required<BrainOverviewToolDeps> = {
  privacy: async (readerId) => (await import('$lib/server/privacy')).liveBrainPrivacy(readerId),
  overview: async () => {
    const [{ brainOverview }, { brainIntakeDb }] = await Promise.all([import('$lib/server/brain/overview'), import('$lib/server/brain/intake/port')])
    return brainOverview(await brainIntakeDb())
  },
  graphMap: async (readerId, limit) => {
    const [{ brainGraphMap }, { getDb }] = await Promise.all([import('$lib/server/brain/overview'), import('$lib/server/db')])
    return brainGraphMap(getDb(), { userId: readerId }, limit)
  },
  embeddingMap: async (readerId) => {
    const [{ brainEmbeddingMap }, { getDb }] = await Promise.all([import('$lib/server/brain/overview'), import('$lib/server/db')])
    return brainEmbeddingMap(getDb(), { userId: readerId })
  },
}

const MEMBER_ROLES = ['admin', 'member', 'agent']
const noInput = z.object({}).strict()
const graphMapInput = z.object({ limit: z.number().int().min(1).max(300).default(150) }).strict()

export function createBrainOverviewTools(deps: BrainOverviewToolDeps = {}): ToolDescriptor[] {
  const d = { ...live, ...deps }
  return [
    {
      name: 'brain.overview',
      module: 'memory',
      summary:
        'The company brain at a glance: per reporting module and kind, how many items are reported, embedded (have a vector), in the graph (entities, mentions, observed activity) and cited by the wiki (items, pages, citations), with the graph and wiki queues (pending, processed, failed); entities and wiki pages per kind; how many wiki pages have a current vector. Counts only, never titles or text.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return d.overview()
      },
    },
    {
      name: 'brain.graph_map',
      module: 'memory',
      summary:
        'A map of the company graph: the most mentioned entities (kind, name, how often, which modules mention them) and the links between them — observed activity (with its verb) and being mentioned together (weighted by how many items). Only what you may read counts. {"limit"} entities, default 150, at most 300.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: graphMapInput,
      handler: async (ctx, input) => {
        const { limit } = graphMapInput.parse(input ?? {})
        const [map, privacy] = await Promise.all([d.graphMap(ctx.principal.id, limit), d.privacy(ctx.principal.id)])
        return maskGraphMap(privacy, map)
      },
    },
    {
      name: 'brain.embedding_map',
      module: 'memory',
      summary:
        'A map of the company brain by meaning: the newest items you may read (their module, kind, title and link), the wiki pages and the most mentioned entities, laid out in 2D from their vectors — near means similar. Points have x and y in [-1, 1].',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (ctx, input) => {
        noInput.parse(input ?? {})
        const [map, privacy] = await Promise.all([d.embeddingMap(ctx.principal.id), d.privacy(ctx.principal.id)])
        return maskEmbeddingMap(privacy, map)
      },
    },
  ]
}
