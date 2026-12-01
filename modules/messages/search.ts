import type { MessageDto } from '$lib/ports/messages'
import { canUse, isId, messageDtos, MessagesError, type MessagesDeps, type SearchPort } from './service'

/**
 * Search inside one conversation (wish a689d1b9): Postgres full-text for the words typed plus
 * semantic search over message embeddings (made through the gateway). Embeddings are filled
 * lazily: each search embeds up to SEARCH_BACKFILL_LIMIT not-yet-embedded messages of that
 * conversation (newest first), and says `partial` while older ones are still waiting.
 */

export const MAX_QUERY = 200
export const SEARCH_LIMIT = 30
export const SEARCH_BACKFILL_LIMIT = 200
const EMBED_BATCH = 50
/** Cosine distance a semantic hit must be within (similarity ≥ 0.45). */
export const SEMANTIC_MAX_DISTANCE = 0.55

export type SearchHit = { message: MessageDto; match: 'keyword' | 'semantic' | 'both' }
export type SearchResult = { hits: SearchHit[]; partial: boolean }

function requireSearch(d: MessagesDeps): SearchPort {
  if (!d.search) throw new Error('messages: search is not wired (deps.search), cannot search')
  return d.search
}

async function backfill(d: MessagesDeps, search: SearchPort, actorId: string, conversationId: string): Promise<boolean> {
  const todo = await d.store.unembedded(conversationId, SEARCH_BACKFILL_LIMIT + 1)
  const now = todo.slice(0, SEARCH_BACKFILL_LIMIT)
  for (let i = 0; i < now.length; i += EMBED_BATCH) {
    const batch = now.slice(i, i + EMBED_BATCH)
    const vectors = await search.embed(actorId, batch.map((m) => m.body))
    if (vectors.length !== batch.length) throw new Error(`messages: embedder returned ${vectors.length} vectors for ${batch.length} texts`)
    await d.store.setEmbeddings(batch.map((m, j) => ({ messageId: m.id, embedding: vectors[j]! })))
  }
  return todo.length > SEARCH_BACKFILL_LIMIT
}

export async function searchMessages(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  rawQuery: string,
  opts: { limit?: number } = {},
): Promise<SearchResult> {
  const query = rawQuery.trim()
  if (query === '') throw new MessagesError('invalid', 'query is required')
  if (query.length > MAX_QUERY) throw new MessagesError('invalid', `query is longer than ${MAX_QUERY} characters`)
  const c = isId(conversationId) ? await d.store.getConversation(conversationId) : null
  if (!c || !(await canUse(d, actorId, c, 'view'))) throw new MessagesError('not_found', 'conversation not found')
  const search = requireSearch(d)
  const limit = Math.min(Math.max(opts.limit ?? SEARCH_LIMIT, 1), 100)

  const partial = await backfill(d, search, actorId, c.id)
  const [queryVector] = await search.embed(actorId, [query])
  if (!queryVector) throw new Error('messages: embedder returned no vector for the query')
  const [keyword, semantic] = await Promise.all([
    d.store.keywordSearch(c.id, query, limit),
    d.store.semanticSearch(c.id, queryVector, SEMANTIC_MAX_DISTANCE, limit),
  ])

  const semanticIds = new Set(semantic.map((m) => m.id))
  const keywordIds = new Set(keyword.map((m) => m.id))
  const ordered = [...keyword, ...semantic.filter((m) => !keywordIds.has(m.id))].slice(0, limit)
  const dtos = await messageDtos(d, ordered)
  return {
    hits: dtos.map((message) => ({
      message,
      match: keywordIds.has(message.id) ? (semanticIds.has(message.id) ? 'both' : 'keyword') : 'semantic',
    })),
    partial,
  }
}
