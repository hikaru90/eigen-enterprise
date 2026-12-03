import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { BRAIN_ENTITY_KINDS } from '$lib/server/brain/graph/kinds'
import type { EntityDetail, EntitySummary } from '$lib/server/brain/graph/read'
import type { CompanyEvidence } from '$lib/server/brain/graph/search'
import type { MergeResult } from '$lib/server/brain/graph/store'
import { BRAIN_GRAPH_TOOL_NAMES } from './manifest'

/**
 * The company graph's tools (plan/phase-brain-wiki.md W2). Memory owns the `brain` namespace.
 *
 * - `brain.search` (member): the company graph's retrieval for the caller — only what the caller
 *   may read (access keys, before ranking), with source refs.
 * - `brain.entity_list` / `brain.entity_get` (member): the company's entities (visible to every
 *   member); what mentions them and what they did only as far as the caller may read.
 * - `brain.entity_merge` (admin): two entities are one; aliases, mentions and activity move over.
 */

export { BRAIN_GRAPH_TOOL_NAMES }

export type BrainGraphToolDeps = {
  search?: (readerId: string, query: string, k: number) => Promise<CompanyEvidence[]>
  list?: (readerId: string, opts: { kind?: (typeof BRAIN_ENTITY_KINDS)[number]; labelContains?: string; limit: number }) => Promise<EntitySummary[]>
  get?: (readerId: string, id: string) => Promise<EntityDetail | null>
  merge?: (fromId: string, intoId: string) => Promise<MergeResult>
}

const live: Required<BrainGraphToolDeps> = {
  search: async (readerId, query, k) => {
    const [{ companyBrainSearch }, { liveSearchDeps }, { getDb }] = await Promise.all([
      import('$lib/server/brain/graph/search'),
      import('$lib/server/brain/graph/live'),
      import('$lib/server/db'),
    ])
    return companyBrainSearch({ userId: readerId }, query, k, liveSearchDeps(getDb()))
  },
  list: async (readerId, opts) => {
    const [{ entityList }, { getDb }] = await Promise.all([import('$lib/server/brain/graph/read'), import('$lib/server/db')])
    return entityList(getDb(), { userId: readerId }, opts)
  },
  get: async (readerId, id) => {
    const [{ entityGet }, { getDb }] = await Promise.all([import('$lib/server/brain/graph/read'), import('$lib/server/db')])
    return entityGet(getDb(), { userId: readerId }, id)
  },
  merge: async (fromId, intoId) => {
    const [{ mergeEntities }, { brainIntakeDb }, { ageProjection, dbCypherRunner }] = await Promise.all([
      import('$lib/server/brain/graph/store'),
      import('$lib/server/brain/intake/port'),
      import('$lib/server/brain/graph/age'),
    ])
    const db = await brainIntakeDb()
    const result = await mergeEntities(db, fromId, intoId)
    await ageProjection(dbCypherRunner(db)).mergeEntity(fromId, intoId)
    return result
  },
}

const MEMBER_ROLES = ['admin', 'member', 'agent']
const searchInput = z.object({ query: z.string().trim().min(1).max(2000), k: z.number().int().min(1).max(50).default(10) }).strict()
const listInput = z
  .object({ kind: z.enum(BRAIN_ENTITY_KINDS).optional(), labelContains: z.string().trim().min(1).max(200).optional(), limit: z.number().int().min(1).max(200).default(50) })
  .strict()
const getInput = z.object({ id: z.string().uuid() }).strict()
const mergeInput = z.object({ fromId: z.string().uuid(), intoId: z.string().uuid() }).strict()

const reader = (ctx: ToolContext) => ctx.principal.id

export function createBrainGraphTools(deps: BrainGraphToolDeps = {}): ToolDescriptor[] {
  const d = { ...live, ...deps }
  return [
    {
      name: 'brain.search',
      module: 'memory',
      summary:
        'Search the company brain’s graph: everything modules shared into it that you may read (company-wide items, items shared with you, your own), ranked by relevance to the query (meaning, words, and the people/projects/organisations it names). Returns evidence with its source (module, kind, id, link) and text.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: searchInput,
      handler: async (ctx, input) => {
        const { query, k } = searchInput.parse(input ?? {})
        return { evidence: await d.search(reader(ctx), query, k) }
      },
    },
    {
      name: 'brain.entity_list',
      module: 'memory',
      summary: `The company brain’s entities (${BRAIN_ENTITY_KINDS.join(', ')}), optionally of one kind or whose name contains a text, most mentioned first. Mention counts count only what you may read.`,
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: listInput,
      handler: async (ctx, input) => ({ entities: await d.list(reader(ctx), listInput.parse(input ?? {})) }),
    },
    {
      name: 'brain.entity_get',
      module: 'memory',
      summary: 'One company-brain entity: its names, the items that mention it and the observed activity it took part in — only as far as you may read them. A merged entity answers as the one it was merged into.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: getInput,
      handler: async (ctx, input) => {
        const { id } = getInput.parse(input ?? {})
        const entity = await d.get(reader(ctx), id)
        if (!entity) throw new Error(`No company-brain entity ${id}`)
        return { entity }
      },
    },
    {
      name: 'brain.entity_merge',
      module: 'memory',
      summary: 'Merge two company-brain entities of the same kind that are one real thing: the first (fromId) lives on as the second (intoId) — its names, mentions and activity move over. Two members are never merged.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: mergeInput,
      activity: () => 'Merged two entities in the company brain',
      handler: async (_ctx, input) => {
        const { fromId, intoId } = mergeInput.parse(input ?? {})
        return d.merge(fromId, intoId)
      },
    },
  ]
}
