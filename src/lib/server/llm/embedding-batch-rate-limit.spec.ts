import { describe, expect, it, vi } from 'vitest'
import { llmCreateEmbeddings } from './llm-client'
import { MODEL_POOL } from './model-pool'

/**
 * A batch of embeddings takes ONE slot of the person's rate limit (2026-12-23: with a slot per text the
 * first kernel.tool_search after a restart held the person's chat for 14 minutes). Its own file, on the real
 * clock and with plain mocks: llm-client.spec.ts's mocks import() per call, which parallel requests race.
 */

vi.mock('$lib/server/env/private-env', () => ({
  env: {
    LLM_BASE_URL: 'https://example.test',
    LLM_MODEL_CHAT: 'gpt-test',
    LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
    LLM_API_KEY: 'key-1',
    // Empty: the default interval, one request a second.
    LLM_MIN_REQUEST_INTERVAL_MS: '',
    LLM_REQUEST_TIMEOUT_MS: '',
    LLM_SERIAL_REQUESTS: '',
  },
}))
vi.mock('$lib/server/db', () => {
  const db: Record<string, unknown> = {}
  db.select = () => db
  db.from = () => db
  db.where = () => db
  db.limit = async () => []
  return { getDb: () => db, withDbUser: async (_userId: string, fn: (tx: unknown) => Promise<unknown>) => fn(db) }
})
vi.mock('$lib/server/activity/log-call', () => ({ logActivityCall: vi.fn() }))
vi.mock('$lib/server/llm/member-daily-cap', () => ({ assertGatewayCallWithinMemberDailyCap: async () => {} }))
vi.mock('$lib/server/llm/preferences', () => ({ isByokBilling: async () => true }))
vi.mock('$lib/server/llm/company-provider', () => ({ companyOwnerId: async () => 'u1' }))
vi.mock('$lib/server/llm/company-ai', () => ({
  companyAiStore: () => ({
    read: async () => ({
      useEigenInference: false,
      picks: { chat: null, stt: null, tts: null, decision: null },
      embeddingModel: null,
    }),
    pinEmbeddingModel: async (model: string) => model,
  }),
}))
vi.mock('$lib/server/llm/endpoint-models', () => ({
  endpointModelIds: async () => new Set(MODEL_POOL.flatMap((m) => Object.values(m.routes))),
}))

describe('the rate limit and a batch of embeddings', () => {
  it('a batch takes one slot, not one per text; the next call keeps its distance from it', async () => {
    const sentAt: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        sentAt.push(Date.now())
        return new Response(JSON.stringify({ usage: { total_tokens: 1 }, data: [{ embedding: [0.1], index: 0 }] }))
      }),
    )
    const texts = Array.from({ length: 20 }, (_, i) => `tool ${i}`)
    const started = Date.now()
    await llmCreateEmbeddings({ task: 'assistant.tool_search_embedding', userId: 'u-batch', input: texts })
    expect(sentAt).toHaveLength(20)
    // A slot per text would take 19 s.
    expect(Date.now() - started).toBeLessThan(5000)

    await llmCreateEmbeddings({ task: 'assistant.tool_search_embedding', userId: 'u-batch', input: 'query' })
    expect(sentAt).toHaveLength(21)
    // The batch's slot starts just before its first request; 100 ms of tolerance for that gap and the timer.
    expect(sentAt[20]! - sentAt[0]!).toBeGreaterThanOrEqual(900)
  })
})
