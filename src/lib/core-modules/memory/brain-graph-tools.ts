import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { DedupePair } from '$lib/server/brain/graph/dedupe'
import type { BrainEntityIdentifier } from '$lib/server/brain/graph/identifiers'
import { BRAIN_ENTITY_KINDS, BRAIN_IDENTIFIER_KINDS, type BrainIdentifierKind } from '$lib/server/brain/graph/kinds'
import type { BrainEntityRef, EntityDetail, EntitySummary } from '$lib/server/brain/graph/read'
import type { CompanyEvidence } from '$lib/server/brain/graph/search'
import type { MergeResult } from '$lib/server/brain/graph/store'
import type { BrainDedupeStatus } from '$lib/server/db/company-graph.schema'
import { maskDedupePair, maskEntityDetail, maskEntityList, maskEvidence, type BrainPrivacy } from '$lib/server/privacy/brain'
import { BRAIN_GRAPH_TOOL_NAMES } from './manifest'

/**
 * The company graph's tools (plan/phase-brain-wiki.md W2). Memory owns the `brain` namespace.
 *
 * - `brain.search` (member): the company graph's retrieval for the caller — only what the caller
 *   may read (access keys, before ranking), with source refs.
 * - `brain.entity_list` / `brain.entity_get` (member): the company's entities (visible to every
 *   member); what mentions them and what they did only as far as the caller may read.
 * - `brain.entity_by_identifier` (member): the entity a web domain or an email address keys
 *   (identifiers.ts, plan/phase-crm.md C0), mentions counted as far as the caller may read.
 * - `brain.entity_identifier_add` / `brain.entity_identifier_remove` (member): key an organisation
 *   by a domain or a person by an address, or take one off again (recorded with who added it).
 * - `brain.entity_merge` (admin): two entities are one; aliases, identifiers, mentions and activity move over.
 * - `brain.dedupe_status` / `brain.dedupe_suggestions` / `brain.dedupe_decide` (admin): the
 *   background dedupe (src/lib/server/brain/graph/dedupe.ts, round 6 X8) — what it merged and
 *   remembered, the pairs it was not sure about and left apart, and a person's decision on one.
 *
 * Privacy mode (owner, 2026-12-14): every read is masked for the caller ($lib/server/privacy/brain) —
 * a hidden member's entity is left out of the list, reads "Hidden person" when fetched, and their
 * names and address read "Hidden person" in evidence, activity and dedupe labels. Stored data is untouched.
 */

export { BRAIN_GRAPH_TOOL_NAMES }

export type BrainGraphToolDeps = {
  search?: (readerId: string, query: string, k: number) => Promise<CompanyEvidence[]>
  list?: (
    readerId: string,
    opts: { kind?: (typeof BRAIN_ENTITY_KINDS)[number]; labelContains?: string; limit: number },
  ) => Promise<EntitySummary[]>
  get?: (readerId: string, id: string) => Promise<EntityDetail | null>
  byIdentifier?: (readerId: string, kind: BrainIdentifierKind, value: string) => Promise<BrainEntityRef | null>
  addIdentifier?: (entityId: string, kind: BrainIdentifierKind, value: string, by: string) => Promise<BrainEntityIdentifier>
  removeIdentifier?: (
    entityId: string,
    kind: BrainIdentifierKind,
    value: string,
  ) => Promise<{ entityId: string; kind: BrainIdentifierKind; value: string }>
  merge?: (fromId: string, intoId: string) => Promise<MergeResult>
  removeAlias?: (
    entityId: string,
    alias: string,
  ) => Promise<{ entityId: string; alias: string; requeuedItems: number }>
  dedupeCounts?: () => Promise<Record<BrainDedupeStatus, number>>
  dedupePairs?: (status: BrainDedupeStatus | null, limit: number) => Promise<DedupePair[]>
  dedupeDecide?: (
    pairId: string,
    choice: 'same' | 'different',
    userId: string,
  ) => Promise<{ status: BrainDedupeStatus; mergedInto: string | null; gone: boolean }>
  /** Privacy mode on the brain's reads, for the caller (live: $lib/server/privacy). */
  privacy?: (readerId: string) => Promise<BrainPrivacy>
}

async function dedupeStore() {
  const [{ pgDedupeStore }, { brainIntakeDb }] = await Promise.all([
    import('$lib/server/brain/graph/dedupe-store'),
    import('$lib/server/brain/intake/port'),
  ])
  return pgDedupeStore(await brainIntakeDb())
}

const live: Required<BrainGraphToolDeps> = {
  privacy: async (readerId) => (await import('$lib/server/privacy')).liveBrainPrivacy(readerId),
  search: async (readerId, query, k) => {
    const [{ companyBrainSearch }, { liveSearchDeps }, { getDb }] = await Promise.all([
      import('$lib/server/brain/graph/search'),
      import('$lib/server/brain/graph/live'),
      import('$lib/server/db'),
    ])
    return companyBrainSearch({ userId: readerId }, query, k, liveSearchDeps(getDb()))
  },
  list: async (readerId, opts) => {
    const [{ entityList }, { getDb }] = await Promise.all([
      import('$lib/server/brain/graph/read'),
      import('$lib/server/db'),
    ])
    return entityList(getDb(), { userId: readerId }, opts)
  },
  get: async (readerId, id) => {
    const [{ entityGet }, { getDb }] = await Promise.all([
      import('$lib/server/brain/graph/read'),
      import('$lib/server/db'),
    ])
    return entityGet(getDb(), { userId: readerId }, id)
  },
  byIdentifier: async (readerId, kind, value) => {
    const [{ entityByIdentifier }, { getDb }] = await Promise.all([
      import('$lib/server/brain/graph/read'),
      import('$lib/server/db'),
    ])
    return entityByIdentifier(getDb(), { userId: readerId }, kind, value)
  },
  addIdentifier: async (entityId, kind, value, by) => {
    const [{ attachIdentifier }, { brainIntakeDb }] = await Promise.all([
      import('$lib/server/brain/graph/identifiers'),
      import('$lib/server/brain/intake/port'),
    ])
    return attachIdentifier(await brainIntakeDb(), entityId, kind, value, { source: 'person', addedBy: by })
  },
  removeIdentifier: async (entityId, kind, value) => {
    const [{ detachIdentifier }, { brainIntakeDb }] = await Promise.all([
      import('$lib/server/brain/graph/identifiers'),
      import('$lib/server/brain/intake/port'),
    ])
    return detachIdentifier(await brainIntakeDb(), entityId, kind, value)
  },
  merge: async (fromId, intoId) => {
    const [{ mergeLive }, { brainIntakeDb }] = await Promise.all([
      import('$lib/server/brain/graph/dedupe-live'),
      import('$lib/server/brain/intake/port'),
    ])
    return mergeLive(await brainIntakeDb(), fromId, intoId)
  },
  removeAlias: async (entityId, alias) => {
    const [{ removeAliasLive }, { brainIntakeDb }] = await Promise.all([
      import('$lib/server/brain/graph/dedupe-live'),
      import('$lib/server/brain/intake/port'),
    ])
    return removeAliasLive(await brainIntakeDb(), entityId, alias)
  },
  dedupeCounts: async () => (await dedupeStore()).counts(),
  dedupePairs: async (status, limit) => (await dedupeStore()).pairs(status, limit),
  dedupeDecide: async (pairId, choice, userId) =>
    (await import('$lib/server/brain/graph/dedupe-live')).decideSuggestionLive(
      pairId,
      choice,
      userId,
    ),
}

const MEMBER_ROLES = ['admin', 'member', 'agent']
const searchInput = z
  .object({
    query: z.string().trim().min(1).max(2000),
    k: z.number().int().min(1).max(50).default(10),
  })
  .strict()
const listInput = z
  .object({
    kind: z.enum(BRAIN_ENTITY_KINDS).optional(),
    labelContains: z.string().trim().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict()
const getInput = z.object({ id: z.string().uuid() }).strict()
const identifierValue = z.string().trim().min(1).max(320)
const byIdentifierInput = z.object({ kind: z.enum(BRAIN_IDENTIFIER_KINDS), value: identifierValue }).strict()
const identifierEditInput = z
  .object({ entityId: z.string().uuid(), kind: z.enum(BRAIN_IDENTIFIER_KINDS), value: identifierValue })
  .strict()
const mergeInput = z.object({ fromId: z.string().uuid(), intoId: z.string().uuid() }).strict()
const aliasRemoveInput = z
  .object({ entityId: z.string().uuid(), alias: z.string().trim().min(1).max(500) })
  .strict()
const dedupeStatusInput = z.object({ limit: z.number().int().min(1).max(100).default(20) }).strict()
const dedupeSuggestionsInput = z
  .object({ limit: z.number().int().min(1).max(100).default(50) })
  .strict()
const dedupeDecideInput = z
  .object({ pairId: z.string().uuid(), choice: z.enum(['same', 'different']) })
  .strict()

const pairView = (p: DedupePair) => ({
  id: p.id,
  kind: p.kind,
  a: { id: p.entityA, label: p.aLabel },
  b: { id: p.entityB, label: p.bLabel },
  distance: p.distance,
  status: p.status,
  decisionId: p.decisionId,
  decidedBy: p.decidedBy,
  mergedInto: p.mergedInto,
  updatedAt: p.updatedAt.toISOString(),
})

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
        const [evidence, privacy] = await Promise.all([d.search(reader(ctx), query, k), d.privacy(reader(ctx))])
        return { evidence: maskEvidence(privacy, evidence) }
      },
    },
    {
      name: 'brain.entity_list',
      module: 'memory',
      summary: `The company brain’s entities (${BRAIN_ENTITY_KINDS.join(', ')}), optionally of one kind or whose name contains a text, most mentioned first. Mention counts count only what you may read.`,
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: listInput,
      handler: async (ctx, input) => {
        const [entities, privacy] = await Promise.all([d.list(reader(ctx), listInput.parse(input ?? {})), d.privacy(reader(ctx))])
        return { entities: maskEntityList(privacy, entities) }
      },
    },
    {
      name: 'brain.entity_get',
      module: 'memory',
      summary:
        'One company-brain entity: its names, its identifiers (an organisation’s web domains, a person’s email addresses), the items that mention it and the observed activity it took part in — only as far as you may read them. A merged entity answers as the one it was merged into.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: getInput,
      handler: async (ctx, input) => {
        const { id } = getInput.parse(input ?? {})
        const entity = await d.get(reader(ctx), id)
        if (!entity) throw new Error(`No company-brain entity ${id}`)
        return { entity: maskEntityDetail(await d.privacy(reader(ctx)), entity) }
      },
    },
    {
      name: 'brain.entity_by_identifier',
      module: 'memory',
      summary:
        'The company-brain entity a web domain (kind `domain`: an organisation; `www.`, paths and subdomains are dropped, so `https://www.acme.co.uk/about` is acme.co.uk) or an email address (kind `email`: a person) belongs to, with its identifiers; null when none. Mentions count only what you may read.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'read',
      inputSchema: byIdentifierInput,
      handler: async (ctx, input) => {
        const { kind, value } = byIdentifierInput.parse(input ?? {})
        return { entity: await d.byIdentifier(reader(ctx), kind, value) }
      },
    },
    {
      name: 'brain.entity_identifier_add',
      module: 'memory',
      summary:
        'Key a company-brain entity by a web domain (kind `domain`, organisations only; stored as the registrable domain; free-mail domains like gmail.com or web.de are refused) or an email address (kind `email`, people only). One domain or address belongs to one entity: if another holds it, this is refused with its name (merge the two if they are one).',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'mutate',
      inputSchema: identifierEditInput,
      activity: () => 'Added a domain or address to an entity in the company brain',
      handler: async (ctx, input) => {
        const { entityId, kind, value } = identifierEditInput.parse(input ?? {})
        return { identifier: await d.addIdentifier(entityId, kind, value, ctx.principal.id) }
      },
    },
    {
      name: 'brain.entity_identifier_remove',
      module: 'memory',
      summary:
        'Take a web domain (kind `domain`) or an email address (kind `email`) off a company-brain entity it wrongly keys. The entity, its names and its mentions stay.',
      permission: { roles: MEMBER_ROLES },
      auditClass: 'mutate',
      inputSchema: identifierEditInput,
      activity: () => 'Removed a domain or address from an entity in the company brain',
      handler: async (_ctx, input) => {
        const { entityId, kind, value } = identifierEditInput.parse(input ?? {})
        return d.removeIdentifier(entityId, kind, value)
      },
    },
    {
      name: 'brain.entity_merge',
      module: 'memory',
      summary:
        'Merge two company-brain entities of the same kind that are one real thing: the first (fromId) lives on as the second (intoId) — its names, domains and addresses, mentions and activity move over. Two members are never merged.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: mergeInput,
      activity: () => 'Merged two entities in the company brain',
      handler: async (_ctx, input) => {
        const { fromId, intoId } = mergeInput.parse(input ?? {})
        return d.merge(fromId, intoId)
      },
    },
    {
      name: 'brain.entity_alias_remove',
      module: 'memory',
      summary:
        'Remove a name that was wrongly attached to a company-brain entity (it is someone or something else): the name stops pointing at the entity, and the items that mentioned it under that name are read again in the background, so the name gets its own entry (or a match the brain is sure of). The entity’s own name cannot be removed.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: aliasRemoveInput,
      activity: () => 'Removed a wrong name from an entity in the company brain',
      handler: async (_ctx, input) => {
        const { entityId, alias } = aliasRemoveInput.parse(input ?? {})
        return d.removeAlias(entityId, alias)
      },
    },
    {
      name: 'brain.dedupe_status',
      module: 'memory',
      summary:
        'The company brain’s background dedupe of people and organisations: how many pairs it merged (a model was sure, or a person said merge), remembered as different, or left apart because it was not sure (`waiting`), and the pairs it looked at most recently.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: dedupeStatusInput,
      handler: async (ctx, input) => {
        const { limit } = dedupeStatusInput.parse(input ?? {})
        const [counts, recent, privacy] = await Promise.all([d.dedupeCounts(), d.dedupePairs(null, limit), d.privacy(reader(ctx))])
        return { counts, recent: recent.map((p) => pairView(maskDedupePair(privacy, p))) }
      },
    },
    {
      name: 'brain.dedupe_suggestions',
      module: 'memory',
      summary:
        'Pairs of company-brain people or organisations the background dedupe was not sure about and left apart. No one is asked and nothing has to be done: it looks at a pair again by itself when there is new evidence. Use brain.dedupe_decide to decide one yourself.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: dedupeSuggestionsInput,
      handler: async (ctx, input) => {
        const { limit } = dedupeSuggestionsInput.parse(input ?? {})
        const [pairs, privacy] = await Promise.all([d.dedupePairs('waiting', limit), d.privacy(reader(ctx))])
        return { suggestions: pairs.map((p) => pairView(maskDedupePair(privacy, p))) }
      },
    },
    {
      name: 'brain.dedupe_decide',
      module: 'memory',
      summary:
        'Decide one dedupe suggestion yourself: choice `same` merges the two entries (the member’s, or the more mentioned, lives on), `different` keeps them apart and the pair is never looked at again.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: dedupeDecideInput,
      activity: () => 'Answered a company-brain duplicate suggestion',
      handler: async (ctx, input) => {
        const { pairId, choice } = dedupeDecideInput.parse(input ?? {})
        return d.dedupeDecide(pairId, choice, ctx.principal.id)
      },
    },
  ]
}
