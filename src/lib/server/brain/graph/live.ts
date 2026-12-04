import type { CompilerDeps } from './compiler'
import type { SearchDeps, SearchRow } from './search'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { ageProjection, dbCypherRunner } from './age'
import { brainEntitySame } from './decision-kinds'
import { extractCompanyGraph } from './extract'
import { pgResolverStore } from './store'

/**
 * The company graph's live wiring: every model call goes through the gateway (embeddings,
 * extraction, the reranker) or Jev (brain.entity_same, decision_log), on the company's provider,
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

export function liveCompilerDeps(db: AppDatabase): CompilerDeps {
  return {
    db,
    store: pgResolverStore(db),
    payerOf,
    embedContent: (payer, text) => embedAs(payer, text, 'brain.company_content_embedding'),
    embedLabel: (payer, label) => embedAs(payer, label, 'brain.entity_embedding'),
    extract: (payer, item) => asPayer(payer, () => extractCompanyGraph({ payerUserId: payer, title: item.title, text: item.text })),
    same: (payer) => async (mention, candidate, aliases) => {
      const { decide } = await import('$lib/server/decisions/decide')
      const r = await asPayer(payer, () =>
        decide(brainEntitySame, { mention, candidate: { id: candidate.id, label: candidate.label, kind: candidate.kind, aliases } }, { requestedBy: payer, subjectUserId: null, judge: { none: true } }),
      )
      // Shadow with no current judge returns `observed`: the compiler acts on Jev's observed choice,
      // because the company graph itself is in shadow (served to no turn until W6 decides).
      // Jev's confidence goes along: resolve.ts attaches only on a sure `same` (ENTITY_SAME_SURE).
      if (r.outcome === 'decided') return { choice: r.choice, confidence: r.source === 'jev' ? r.confidence : null, decisionId: r.decisionId }
      if (r.outcome === 'observed' && r.jev) return { choice: r.jev.choice, confidence: r.jev.confidence, decisionId: r.decisionId }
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
