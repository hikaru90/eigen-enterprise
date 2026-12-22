import type { CompilerDeps } from './compiler'
import type { SearchDeps, SearchRow } from './search'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { ageProjection, dbCypherRunner } from './age'
import { brainEntityKind, brainEntityRelation, brainEntitySame, brainGraphWorthReading } from './decision-kinds'
import { chatContent, extractCompanyGraph, EXTRACT_MAX_TOKENS, namesMessages, parseNames, type GraphReader } from './extract'
import type { DecisionResult } from '$lib/server/decisions/decide'
import { pgResolverStore } from './store'

/**
 * The company graph's live wiring: every model call goes through the gateway (embeddings,
 * extraction, the reranker) or Clef (brain.entity_same, decision_log), on the company's provider,
 * billed to the item's owner — the company owner for a company-owned item (like brain.meta_level).
 * Text is sealed with the company key; the AAD names the owner (or `company`).
 */

const SEAL_TABLE = 'brain_content'
const SEAL_COLUMN = 'text'
const sealSubject = (ownerUserId: string | null) => ownerUserId ?? 'company'

async function asPayer<T>(payer: string, fn: () => Promise<T>): Promise<T> {
  const [{ withDbUser }, { onCompanyProvider }] = await Promise.all([import('$lib/server/db'), import('$lib/server/llm/company-provider')])
  return withDbUser(payer, () => onCompanyProvider(fn))
}

export async function payerOf(item: Pick<BrainQueueItem, 'ownerUserId'>): Promise<string> {
  if (item.ownerUserId) return item.ownerUserId
  const { companyOwnerId } = await import('$lib/server/llm/company-provider')
  const owner = await companyOwnerId()
  if (!owner) throw new Error('The company has no owner yet, so a company-owned item cannot be compiled into the company graph.')
  return owner
}

export async function embedAs(payer: string, text: string, task: 'brain.company_content_embedding' | 'brain.entity_embedding' | 'brain.retrieval_embedding'): Promise<number[]> {
  const { createThoughtEmbedding } = await import('$lib/server/llm/embedding')
  return asPayer(payer, () => createThoughtEmbedding(payer, text, task))
}

/**
 * Shadow kinds with no current judge return `observed`; the graph acts on Clef's observed choice (the
 * graph is itself in shadow, like brain.entity_same). No answer fails the item — not retried
 * (intake/pass.ts isTransientFailure), it waits for the item's next version or brain.intake_retry.
 */
function clefChoice<C extends string>(r: DecisionResult<C>, kind: string): C {
  if (r.outcome === 'decided') return r.choice
  if (r.outcome === 'observed' && r.clef) return r.clef.choice
  throw new Error(`${kind}: Clef gave no answer.`)
}

/** The extraction's engines for one payer (already inside asPayer): Clef for every closed set, the gateway for the names. */
export function liveGraphReader(payer: string): GraphReader {
  const opts = { requestedBy: payer, subjectUserId: null, judge: { none: true as const } }
  return {
    async worthReading(part) {
      const { decide } = await import('$lib/server/decisions/decide')
      return clefChoice(await decide(brainGraphWorthReading, part, opts), brainGraphWorthReading.id) === 'yes'
    },
    async names(part) {
      const { llmChatCompletion } = await import('$lib/server/llm/llm-client')
      const response = await llmChatCompletion({
        userId: payer,
        messages: namesMessages(part),
        temperature: 0,
        responseFormat: 'json_object',
        task: 'brain.entity_extraction',
        contentOrigin: 'memory',
        maxTokens: EXTRACT_MAX_TOKENS,
      })
      return parseNames(chatContent(response), { title: part.item.title })
    },
    async kinds(part, names) {
      const { decideMany } = await import('$lib/server/decisions/decide')
      const rs = await decideMany(brainEntityKind, names.map((name) => ({ input: { part, name } })), opts)
      return rs.map((r) => clefChoice(r, brainEntityKind.id))
    },
    async relations(part, pairs) {
      const { decideMany } = await import('$lib/server/decisions/decide')
      const rs = await decideMany(brainEntityRelation, pairs.map((p) => ({ input: { part, ...p } })), opts)
      return rs.map((r) => clefChoice(r, brainEntityRelation.id))
    },
  }
}

export function liveCompilerDeps(db: AppDatabase): CompilerDeps {
  return {
    db,
    store: pgResolverStore(db),
    payerOf,
    embedContent: (payer, text) => embedAs(payer, text, 'brain.company_content_embedding'),
    embedLabel: (payer, label) => embedAs(payer, label, 'brain.entity_embedding'),
    extract: (payer, item) => asPayer(payer, () => extractCompanyGraph(item, liveGraphReader(payer))),
    same: (payer) => async (mention, candidate, aliases) => {
      const { decide } = await import('$lib/server/decisions/decide')
      const r = await asPayer(payer, () =>
        decide(brainEntitySame, { mention, candidate: { id: candidate.id, label: candidate.label, kind: candidate.kind, aliases } }, { requestedBy: payer, subjectUserId: null, judge: { none: true } }),
      )
      // Shadow with no current judge returns `observed`: the compiler acts on Clef's observed choice,
      // because the company graph itself is in shadow (served to no turn until W6 decides).
      // Clef's confidence goes along: resolve.ts attaches only on a sure `same` (ENTITY_SAME_SURE).
      if (r.outcome === 'decided') return { choice: r.choice, confidence: r.source === 'jev' ? r.confidence : null, decisionId: r.decisionId }
      if (r.outcome === 'observed' && r.clef) return { choice: r.clef.choice, confidence: r.clef.confidence, decisionId: r.decisionId }
      throw new Error(`brain.entity_same gave no decision (${r.outcome})`)
    },
    // Through the compiler's own handle: the tick runs with no request, so getDb() is not there.
    seal: async (item, plaintext) => {
      const { encryptCompanyValueVia } = await import('$lib/server/crypto/tenant-encryption')
      return encryptCompanyValueVia(db, { userId: sealSubject(item.ownerUserId), table: SEAL_TABLE, column: SEAL_COLUMN, plaintext })
    },
    projection: ageProjection(dbCypherRunner(db)),
    next: async (limit) => (await import('$lib/server/brain/intake/port')).claimItemsFor('graph', limit, db),
    mark: async (item, result) => (await import('$lib/server/brain/intake/port')).markProcessed('graph', item.id, item.version, result, db),
    release: async (ids) => (await import('$lib/server/brain/intake/port')).releaseClaims('graph', ids, db),
    record: async (pass) => (await import('$lib/server/brain/intake/port')).recordPass(pass, db),
  }
}

export async function unsealContent(db: AppDatabase, row: Pick<SearchRow, 'sealedText' | 'ownerUserId'>): Promise<string> {
  const { decryptCompanyValueVia } = await import('$lib/server/crypto/tenant-encryption')
  return decryptCompanyValueVia(db, { userId: sealSubject(row.ownerUserId), table: SEAL_TABLE, column: SEAL_COLUMN, ciphertext: row.sealedText })
}

/** Search on `db` (the member's RLS session in a request; the condition is applied either way). */
export function liveSearchDeps(db: AppDatabase): SearchDeps {
  return {
    db,
    embed: async (readerId, query) => {
      const { createThoughtEmbedding } = await import('$lib/server/llm/embedding')
      return createThoughtEmbedding(readerId, query, 'brain.retrieval_embedding')
    },
    unseal: (row) => unsealContent(db, row),
    rerank: async (readerId, query, candidates, topK) => {
      const { rerankCandidates } = await import('$lib/server/retrieval/reranker')
      return rerankCandidates(readerId, query, candidates, undefined, topK)
    },
  }
}

/**
 * `ctx.brainEntities.ensure` (CRM, coreApi 1.6.0): ensure.ts on the brain's admin handle (the graph's
 * writer, like attachIdentifier), each attempt's writes in one transaction. A new entity's label vector
 * is billed to the company owner: the entity is the company's, like a company-owned item's.
 */
export async function liveEnsureEntity(
  moduleId: string,
  input: import('../../../../../contracts/sdk/official/brain-intake').BrainEntityEnsure,
  by: string | null,
): Promise<import('../../../../../contracts/sdk/official/brain-intake').BrainEnsuredEntity> {
  const [{ brainIntakeDb }, { ensureEntity }, { claimIdentifier, identifiersOf }, { companyOwnerId }] = await Promise.all([
    import('$lib/server/brain/intake/port'),
    import('./ensure'),
    import('./identifiers'),
    import('$lib/server/llm/company-provider'),
  ])
  const storeOn = (h: AppDatabase): import('./ensure').EnsureStore => ({
    ...pgResolverStore(h),
    claim: (entityId, kind, value, opts) => claimIdentifier(h, entityId, kind, value, opts),
    identifiersOf: async (entityId) => (await identifiersOf(h, [entityId])).get(entityId) ?? [],
  })
  const db = await brainIntakeDb()
  return ensureEntity(
    {
      store: storeOn(db),
      transaction: (fn) => db.transaction((tx) => fn(storeOn(tx as unknown as AppDatabase))),
      embed: async (label) => {
        const owner = await companyOwnerId()
        if (!owner) throw new Error('The company has no owner yet, so a new brain entity cannot be created (its label’s vector is billed to the owner).')
        return embedAs(owner, label, 'brain.entity_embedding')
      },
    },
    input,
    { moduleId, by },
  )
}
