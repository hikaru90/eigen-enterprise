import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ExtendedPrivateEnv } from '$lib/server/env/private-env'
import { fetchMockInit, fetchMockUrl } from '$lib/test/vitest-mock-call'
import { LlmDailyCapError, LlmNotConfiguredError } from './errors'
import {
  chatCompletionText,
  DEFAULT_CHAT_MAX_TOKENS,
  describeChatModel,
  llmChatCompletion,
  llmChatCompletionStream,
  sseDataPayloads,
  llmCreateEmbeddings,
  llmCreateSpeech,
  llmCreateTranscription,
} from './llm-client'
import { LOW_REASONING_ALLOWANCE, MODEL_POOL, ModelNotInPoolError, recommendedModel, type PoolModel } from './model-pool'

/** Spec only: the traits no pool model has today (a fixed temperature, a tool cap). */
const FIXED_TEMPERATURE: PoolModel = {
  id: 'vendor/fixed-temperature',
  slot: 'chat',
  routes: { endpoint: 'vendor/fixed-temperature', opper: 'eu-host/fixed-temperature' },
  vettedOn: '2026-12-22',
  note: 'Spec only.',
  supportsTemperature: false,
  maxTools: 128,
}
const specPool = MODEL_POOL as PoolModel[]
specPool.push(FIXED_TEMPERATURE)

/** The company's own endpoint lists the pool's canonical ids: chat runs the pool's pick there. */
const POOL_CHAT = recommendedModel('chat', 'endpoint')
/** It thinks, at its default on an own endpoint: its allowance goes on top of every text budget (chatOutputBudget). */
const POOL_THINKING = MODEL_POOL.find((m) => m.id === POOL_CHAT)!.reasoningBudget!

/** The company's per-person daily AI cap (DC3): unset (null) unless a spec sets it. */
const { capStore } = vi.hoisted(() => ({
  capStore: {
    cap: null as number | null,
    roles: {} as Record<string, 'owner' | 'admin' | 'member'>,
    spent: {} as Record<string, number>,
  },
}))
vi.mock('$lib/server/llm/company-monthly-limit-store', () => ({
  companyMonthlyLimitStore: { read: async () => ({ limitEur: null, useEigenInference: true }) },
}))
vi.mock('$lib/server/llm/member-daily-cap-store', () => ({
  memberDailyCapStore: {
    readCapUsd: async () => capStore.cap,
    roleOf: async (userId: string) => capStore.roles[userId] ?? null,
    kindOf: async (userId: string) => (capStore.roles[userId] ? 'human' : null),
    spentUsdSince: async (userId: string) => capStore.spent[userId] ?? 0,
    setCapUsd: async () => {},
  },
}))

const { mockEnv, logActivityCallMock, getDbMock, decryptTenantValueMock, PostHogCtor } =
  vi.hoisted(() => {
    function makeDbMock() {
      // Returns a chainable Drizzle-style builder that resolves to [] (no DB rows).
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.from = () => chain
      chain.where = () => chain
      chain.and = () => chain
      chain.limit = () => Promise.resolve([])
      return chain
    }

    return {
      mockEnv: {
        LLM_BASE_URL: 'https://example.test',
        LLM_MODEL_CHAT: 'gpt-test',
        LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
        LLM_MIN_REQUEST_INTERVAL_MS: '0',
        LLM_REQUEST_TIMEOUT_MS: '',
        LLM_SERIAL_REQUESTS: '',
        LLM_API_KEY: 'key-1',
        SERVICE_API_KEY_EUROUTER: 'service-eurouter-key',
        SERVICE_API_KEY_OPENROUTER: 'service-openrouter-key',
      } as ExtendedPrivateEnv,
      logActivityCallMock: vi.fn(),
      getDbMock: vi.fn(() => makeDbMock()),
      decryptTenantValueMock: vi.fn(async () => 'decrypted-key'),
      PostHogCtor: vi.fn(),
    }
  })

vi.mock('$lib/server/env/private-env', () => ({
  env: mockEnv,
}))

vi.mock('$lib/server/db', () => ({
  getDb: getDbMock,
  withDbUser: async (_userId: string, fn: (db: ReturnType<typeof getDbMock>) => Promise<unknown>) =>
    fn(getDbMock()),
}))

vi.mock('$lib/server/activity/log-call', () => ({
  logActivityCall: logActivityCallMock,
}))

// Box PostHog capture is retired (plan/traces-phone-home.md T6): no model call may make a PostHog client.
vi.mock('posthog-node', () => ({ PostHog: PostHogCtor }))

vi.mock('$lib/server/llm/preferences', () => ({
  isByokBilling: vi.fn(async () => true),
}))

/**
 * Since CB1 the gateway resolves the COMPANY's source (the Settings → AI switch), not the
 * caller's billing mode. These specs keep steering it through the `isByokBilling` mock: the
 * switch is off (own key) exactly when it answers true. The company's key is on account 'u1'.
 */
const { companyPicks, pinnedEmbedding } = vi.hoisted(() => ({
  companyPicks: { chat: null as string | null, stt: null as string | null, tts: null as string | null, decision: null as string | null },
  pinnedEmbedding: { model: null as string | null },
}))
vi.mock('$lib/server/llm/company-ai', () => ({
  companyAiStore: () => ({
    read: async () => {
      const { isByokBilling } = await import('$lib/server/llm/preferences')
      return {
        useEigenInference: !(await isByokBilling('u1')),
        picks: { ...companyPicks },
        embeddingModel: pinnedEmbedding.model,
      }
    },
    pinEmbeddingModel: async (model: string) => model,
  }),
}))
/**
 * The company endpoint's model list (`GET {base}/models`, endpoint-models.ts). By default it lists
 * every route of the pool, so a model routes under its first namespace (the canonical ids for chat
 * and embeddings, Opper's for speech, voice and decisions); a test narrows it to what it needs.
 */
const { endpointListed } = vi.hoisted(() => ({ endpointListed: new Set<string>() }))
vi.mock('$lib/server/llm/endpoint-models', () => ({
  endpointModelIds: async () => endpointListed,
  resetEndpointModelsCache: () => {},
}))
function listEveryPoolRoute(): void {
  endpointListed.clear()
  for (const m of MODEL_POOL) for (const route of Object.values(m.routes)) if (route) endpointListed.add(route)
}
listEveryPoolRoute()
beforeEach(() => listEveryPoolRoute())

vi.mock('$lib/server/llm/company-provider', () => ({
  companyOwnerId: async () => 'u1',
}))

vi.mock('$lib/server/crypto/tenant-encryption', () => ({
  decryptTenantValue: decryptTenantValueMock,
}))

function mockSequentialDbLimitResults(...results: unknown[][]) {
  let index = 0
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.from = () => chain
  chain.where = () => chain
  chain.limit = () => {
    const rows = results[index] ?? []
    index += 1
    return Promise.resolve(rows)
  }
  getDbMock.mockReturnValue(chain)
  return chain
}

function fetchThatWaitsForAbort(): ReturnType<typeof vi.fn> {
  return vi.fn((_url: unknown, init?: RequestInit) => {
    return new Promise((_resolve, reject) => {
      const signal = init?.signal
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      signal?.addEventListener('abort', () => reject(signal.reason))
    })
  })
}

function response(ok: boolean, status: number, body: unknown): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

describe('llm client retries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
  })

  it('chat succeeds and logs cost as 0 when response has no usage field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { choices: [] })),
    )

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.chat.chat.success(attempt=1)',
        attempt: 1,
        outcome: 'ok',
        baseCostUsd: 0,
        gatewayHost: 'example.test',
      }),
    )
  })

  it('sends neither a session id nor a reasoning effort to an onboarding provider outside the pool', async () => {
    mockSequentialDbLimitResults(
      [{ provider: 'groq' }],
      [
        {
          provider: 'groq',
          baseUrl: 'https://groq.example/openai/v1',
          apiKey: 'groq-key',
          apiKeyEncrypted: null,
          modelChat: 'llama-test',
          modelEmbedding: null,
        },
      ],
    )
    const fetchMock = vi.fn(async () => response(true, 200, { choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }], aiSessionId: 'conv-42' })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body).not.toHaveProperty('session_id')
    // Not a pool model: no reasoning effort either, whatever the task's level.
    expect(body).not.toHaveProperty('reasoning_effort')
    expect(body).not.toHaveProperty('reasoning')
  })

  it('chat succeeds and logs activity', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 10, completion_tokens: 10 },
          choices: [],
        }),
      ),
    )

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        provider: 'endpoint',
        operation: 'llm.chat.chat.success(attempt=1)',
        gatewayHost: 'example.test',
      }),
    )
  })

  it('sends nothing to PostHog, even with POSTHOG_API_KEY set — retired on boxes (traces T6)', async () => {
    mockEnv.POSTHOG_API_KEY = 'phc_test'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
        }),
      ),
    )
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }], aiSessionId: 'session-1' })
    vi.stubGlobal('fetch', vi.fn(async () => response(false, 500, { error: 'down' })))
    await expect(llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })).rejects.toThrow(/LLM HTTP 500/)
    expect(PostHogCtor).not.toHaveBeenCalled()
    delete mockEnv.POSTHOG_API_KEY
  })


  it('chat includes temperature when provided', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        choices: [],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
    })

    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      temperature?: number
      model?: string
    }
    expect(body.temperature).toBe(0.7)
    expect(body.model).toBe(POOL_CHAT)
  })

  it('chat retries exactly three attempts then fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(false, 500, { error: 'down' })),
    )
    await expect(
      llmChatCompletion({
        task: 'memory.split_capture',
        userId: 'u1',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toThrow(/LLM HTTP 500/)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  // demo box 2026-11-25: a compaction summary came back finish_reason "length" at
  // 1639 of 8192 tokens (prompt 2410 + 1639 ≈ a 4k-context upstream provider).
  // The answer was cut short by the provider, not by our budget.
  it('retries a reply the provider cut short below our max_tokens', async () => {
    const cut = {
      usage: { prompt_tokens: 2410, completion_tokens: 1639, total_tokens: 4049 },
      choices: [{ finish_reason: 'length', message: { content: 'half a summ' } }],
    }
    const whole = {
      usage: { prompt_tokens: 2410, completion_tokens: 2100, total_tokens: 4510 },
      choices: [{ finish_reason: 'stop', message: { content: 'the whole summary' } }],
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(true, 200, cut))
      .mockResolvedValueOnce(response(true, 200, whole))
    vi.stubGlobal('fetch', fetchMock)

    const out = await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'summarize' }],
      maxTokens: 8192,
    })

    expect(out).toEqual(whole)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // The cut-short call was billed: its activity row keeps the call, under its own name.
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: 'llm.chat.chat.cut_short(attempt=1)', attempt: 1, outcome: 'cut_short' }),
    )
    expect(logActivityCallMock).not.toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: expect.stringMatching(/\.error\(attempt=1\)/) }),
    )
  })

  it('fails loud when every attempt is cut short by the provider', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 2410, completion_tokens: 1639 },
          choices: [{ finish_reason: 'length', message: { content: 'half' } }],
        }),
      ),
    )
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'x' }], maxTokens: 8192 }),
    ).rejects.toThrow(new RegExp(`cut the reply short at 1639 of ${8192 + POOL_THINKING} tokens`))
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('returns a reply that used our whole max_tokens budget as is (finish_reason length)', async () => {
    const full = {
      usage: { prompt_tokens: 10, completion_tokens: DEFAULT_CHAT_MAX_TOKENS + POOL_THINKING },
      choices: [{ finish_reason: 'length', message: { content: 'long' } }],
    }
    vi.stubGlobal('fetch', vi.fn(async () => response(true, 200, full)))
    const out = await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'x' }] })
    expect(out).toEqual(full)
    expect(fetch).toHaveBeenCalledTimes(1)
  })



  it('fails when chat api key is missing', async () => {
    mockEnv.LLM_API_KEY = ''
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toBeInstanceOf(LlmNotConfiguredError)
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toThrow(/LLM_API_KEY/)
  })

  it('parses gateway host from bare hostnames and invalid URLs', async () => {
    mockEnv.LLM_BASE_URL = 'api.example.test/'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { choices: [{ message: { content: 'ok' } }] })),
    )
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ gatewayHost: 'api.example.test' }),
    )
  })

  it('rejects invalid LLM_REQUEST_TIMEOUT_MS', async () => {
    mockEnv.LLM_REQUEST_TIMEOUT_MS = '0'
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toThrow(/LLM_REQUEST_TIMEOUT_MS/)
  })

  it('rejects invalid LLM_MIN_REQUEST_INTERVAL_MS', async () => {
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = 'not-a-number'
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toThrow(/LLM_MIN_REQUEST_INTERVAL_MS/)
  })

  it('falls back to trimmed base URL when gateway host cannot be parsed', async () => {
    mockEnv.LLM_BASE_URL = '%%%not-a-valid-url%%%'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { choices: [] })),
    )
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ gatewayHost: '%%%not-a-valid-url%%%' }),
    )
  })

  it('asks for 1536 dims and shortens a Matryoshka model that ignored it (Qwen3: 4096)', async () => {
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    const fetchMock = vi.fn(async () =>
      response(true, 200, { data: [{ embedding: Array.from({ length: 4096 }, () => 0.5) }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const out = (await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })) as {
      data: { embedding: number[] }[]
    }
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(sent).toMatchObject({ model: 'qwen/qwen3-embedding-8b', dimensions: 1536 })
    expect(out.data[0]!.embedding).toHaveLength(1536)
    expect(Math.hypot(...out.data[0]!.embedding)).toBeCloseTo(1, 10)
  })

  it('embedding succeeds after retries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(false, 500, { error: 'temp' }))
      .mockResolvedValueOnce(response(true, 200, { usage: { total_tokens: 100 }, data: [] }))
    vi.stubGlobal('fetch', fetchMock)

    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.embedding.error(attempt=1)',
        gatewayHost: 'example.test',
      }),
    )
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.embedding.success(attempt=2)',
        gatewayHost: 'example.test',
      }),
    )
  })

  it('fails when required env is missing', async () => {
    mockEnv.LLM_API_KEY = ''
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /LLM_API_KEY/,
    )
  })

  it('fails when base url is missing', async () => {
    mockEnv.LLM_BASE_URL = ''
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toBeInstanceOf(
      LlmNotConfiguredError,
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /LLM_BASE_URL/,
    )
  })

  it('handles non-json error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 404,
            text: async () => 'route missing',
          }) as unknown as Response,
      ),
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /LLM HTTP 404/,
    )
  })

  it('handles non-json chat error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 500,
            text: async () => 'oops',
          }) as unknown as Response,
      ),
    )
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toThrow(/LLM HTTP 500/)
  })

  it('throws fallback error when fetch throws non-error value', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject('boom')),
    )
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toThrow(/failed after 3 attempts/)
  })

  it('embedding throws fallback error on non-error throw', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject('boom')),
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /failed after 3 attempts/,
    )
  })

  it('rejects negative or non-numeric LLM_MIN_REQUEST_INTERVAL_MS', async () => {
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '-1'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { usage: { total_tokens: 5 }, data: [] })),
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /LLM_MIN_REQUEST_INTERVAL_MS must be a non-negative number/,
    )
  })

  it('rate-limits successive calls when interval is configured', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '50'
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          response(true, 200, {
            usage: { prompt_tokens: 1, completion_tokens: 1 },
            choices: [],
          }),
        ),
      )
      const { llmChatCompletion: chat } = await import('./llm-client')
      const first = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
      await vi.advanceTimersByTimeAsync(0)
      const second = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
      await vi.advanceTimersByTimeAsync(50)
      await first
      await second
      expect(fetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('pipelines in-flight requests when overlapping callers do not await prior completions', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '1000'
      const pendingResolvers: Array<(value: Response) => void> = []
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pendingResolvers.push(resolve)
          }),
      )
      vi.stubGlobal('fetch', fetchMock)

      const { llmChatCompletion: chat } = await import('./llm-client')
      const okBody = {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        choices: [{ message: { content: 'ok' } }],
      }

      const first = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: '1' }] })
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const second = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: '2' }] })
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(pendingResolvers).toHaveLength(2)

      const third = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: '3' }] })
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(pendingResolvers).toHaveLength(3)

      for (const resolve of pendingResolvers) {
        resolve(response(true, 200, okBody))
      }
      await Promise.all([first, second, third])
    } finally {
      vi.useRealTimers()
    }
  })

  it('serial mode waits for prior request completion plus interval before the next starts', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '1000'
      mockEnv.LLM_SERIAL_REQUESTS = '1'
      const pendingResolvers: Array<(value: Response) => void> = []
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pendingResolvers.push(resolve)
          }),
      )
      vi.stubGlobal('fetch', fetchMock)

      const { llmChatCompletion: chat } = await import('./llm-client')
      const okBody = {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        choices: [{ message: { content: 'ok' } }],
      }

      const first = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: '1' }] })
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const second = chat({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: '2' }] })
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      pendingResolvers[0]!(response(true, 200, okBody))
      await first
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      pendingResolvers[1]!(response(true, 200, okBody))
      await second
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('llmChatCompletion model override (AI Co-workers C2: only vetted pool models)', () => {
  const platformEnv = mockEnv as Record<string, string | undefined>
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
    companyPicks.chat = null
    Object.assign(platformEnv, {
      PLATFORM_LLM_BASE_URL: 'https://api.opper.ai/v3/compat',
      PLATFORM_LLM_API_KEY: 'service-opper-key',
      PLATFORM_LLM_MODEL_CHAT: 'qwen/qwen3.8-flash',
      PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
      PLATFORM_LLM_PROVIDER: 'opper',
    })
  })

  afterEach(async () => {
    for (const name of ['PLATFORM_LLM_BASE_URL', 'PLATFORM_LLM_API_KEY', 'PLATFORM_LLM_MODEL_CHAT', 'PLATFORM_LLM_MODEL_EMBEDDING', 'PLATFORM_LLM_PROVIDER']) {
      delete platformEnv[name]
    }
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
  })

  function okFetch() {
    const fetchMock = vi.fn(async () =>
      response(true, 200, {
        usage: { prompt_tokens: 3, completion_tokens: 2 },
        choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('on eigenInference a pool chat model wins over the company chat slot, and the call is logged to its caller', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'coworker-1',
      messages: [{ role: 'user', content: 'hi' }],
      modelOverride: 'mistralai/mistral-large-4-0',
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }
    // eigenInference is Opper only: the pool model goes out as its EU route.
    expect(body.model).toBe('mistral:eu/mistral-large-4')
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'coworker-1',
      expect.objectContaining({ operation: 'llm.chat.chat.success(attempt=1)' }),
    )
  })

  it("a conversation's id never goes to the company's own endpoint (only Opper has fields for it)", async () => {
    const fetchMock = okFetch()
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'coworker-1', messages: [{ role: 'user', content: 'hi' }], aiSessionId: 'conv-42' })
    expect(JSON.stringify(fetchMockInit(fetchMock, 0))).not.toContain('conv-42')
  })

  it('logs prompt, completion, cache-read and cache-write tokens the gateway reported', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: {
            prompt_tokens: 12000,
            completion_tokens: 300,
            cost: 0.004,
            prompt_tokens_details: { cached_tokens: 11000, cache_write_tokens: 500 },
          },
          choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
      ),
    )
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'coworker-1', messages: [{ role: 'user', content: 'hi' }] })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'coworker-1',
      expect.objectContaining({
        tokens: { prompt: 12000, completion: 300, cacheRead: 11000, cacheWrite: 500 },
      }),
    )
  })

  it('a model outside the pool fails loud before any request (eigenInference)', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    const fetchMock = okFetch()
    const call = llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'coworker-1',
      messages: [{ role: 'user', content: 'hi' }],
      modelOverride: 'vendor/unvetted-model',
    })
    await expect(call).rejects.toBeInstanceOf(ModelNotInPoolError)
    await expect(call).rejects.toThrow(/"vendor\/unvetted-model" is not in the model pool for the chat slot/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(logActivityCallMock).not.toHaveBeenCalled()
  })

  it('a pool model of another slot is no chat override either (eigenInference)', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    const fetchMock = okFetch()
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }], modelOverride: 'mistral/voxtral-mini-transcribe-3-0' }),
    ).rejects.toBeInstanceOf(ModelNotInPoolError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('on its own key the company names any model of its provider, sent exactly as named (owner, 2026-12-22)', async () => {
    const fetchMock = okFetch()
    for (const model of ['vendor/unvetted-model', 'qwen/qwen3.8-flash']) {
      await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }], modelOverride: model })
    }
    expect([0, 1].map((n) => (JSON.parse(fetchMockInit(fetchMock, n).body as string) as { model: string }).model)).toEqual(['vendor/unvetted-model', 'qwen/qwen3.8-flash'])
  })

  it('a blank override is refused, never read as "no override"', async () => {
    const fetchMock = okFetch()
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }], modelOverride: '  ' }),
    ).rejects.toBeInstanceOf(ModelNotInPoolError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a model that takes no temperature omits it even when the caller passes temperature: 0', async () => {
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hi' }],
      modelOverride: 'vendor/fixed-temperature',
      temperature: 0,
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body.model).toBe('vendor/fixed-temperature')
    expect('temperature' in body).toBe(false)
    expect(body.temperature).toBeUndefined()
  })

  it("on eigenInference a stored chat pick is ignored: it runs on our pick (the company's picks are for its own key)", async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    companyPicks.chat = 'qwen/qwen3.8-flash'
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0,
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body.model).toBe('mistral/deepseek-v4-1-flash-1017')
    expect(body.temperature).toBe(0)
  })

  it('DeepSeek keeps temperature: 0 when passed', async () => {
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hi' }],
      modelOverride: '~deepseek/deepseek-flash-latest',
      temperature: 0,
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body.model).toBe('~deepseek/deepseek-flash-latest')
    expect(body.temperature).toBe(0)
  })
})

describe('llmChatCompletion attachments (files the model reads)', () => {
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUg=='
  const PDF_B64 = 'JVBERi0xLjcKJcOkw7zDtsOf'

  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
  })

  function okFetch() {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { choices: [{ message: { role: 'assistant', content: '{}' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('sends a user message with attachments as OpenAI content parts: text, image_url, file', async () => {
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [
        { role: 'system', content: 'You read brand guides.' },
        {
          role: 'user',
          content: 'Here is the guide.',
          attachments: [
            { type: 'image', mime: 'image/png', base64: PNG_B64 },
            { type: 'pdf', filename: 'guide.pdf', base64: PDF_B64 },
          ],
        },
      ],
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      messages: Array<{ role: string; content: unknown }>
    }
    expect(body.messages[0]).toEqual({ role: 'system', content: 'You read brand guides.' })
    expect(body.messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Here is the guide.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_B64}` } },
        {
          type: 'file',
          file: { filename: 'guide.pdf', file_data: `data:application/pdf;base64,${PDF_B64}` },
        },
      ],
    })
    expect(body.messages[1]).not.toHaveProperty('attachments')
  })

  it('sends a PDF to a model that reads images only (Mistral) as one image per page', async () => {
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    doc.addPage([200, 200])
    const fetchMock = okFetch()
    await llmChatCompletion({
      task: 'drive.image_read',
      userId: 'u1',
      modelOverride: 'mistralai/mistral-large-4-0',
      messages: [{ role: 'user', content: 'Read it.', attachments: [{ type: 'pdf', filename: 'a.pdf', base64: await doc.saveAsBase64() }] }],
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }> }
    expect(body.messages[0]!.content.map((p) => p.type)).toEqual(['text', 'image_url', 'image_url'])
    expect(body.messages[0]!.content[1]!.image_url!.url).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('leaves messages without attachments exactly as before (string content)', async () => {
    const fetchMock = okFetch()
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { messages: unknown[] }
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }])
  })

  it('never sends the file bytes to analytics or the activity log — only what was attached', async () => {
    okFetch()
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [
        {
          role: 'user',
          content: 'Here is the guide.',
          attachments: [{ type: 'pdf', filename: 'guide.pdf', base64: PDF_B64 }],
        },
      ],
    })
    const logged = JSON.stringify(logActivityCallMock.mock.calls)
    expect(logged).not.toContain(PDF_B64)
  })

  it('refuses attachments on a non-user message before any request (fail loud)', async () => {
    const fetchMock = okFetch()
    await expect(
      llmChatCompletion({
        task: 'memory.split_capture',
        userId: 'u1',
        messages: [
          {
            role: 'system',
            content: 'x',
            attachments: [{ type: 'image', mime: 'image/png', base64: PNG_B64 }],
          },
        ],
      }),
    ).rejects.toThrow(/attachments.*user message.*system/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('llmCreateTranscription', () => {
  const platformEnv = mockEnv as Record<string, string | undefined>
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    // The company's own endpoint: speech only has EU (Opper) routes, so it is an Opper-compatible base.
    mockEnv.LLM_BASE_URL = 'https://byok.example/v3/compat'
    mockEnv.LLM_API_KEY = 'key-1'
    // eigenInference on this server: the hosting's endpoint and per-company key
    Object.assign(platformEnv, {
      PLATFORM_LLM_BASE_URL: 'https://api.opper.ai/v3/compat',
      PLATFORM_LLM_API_KEY: 'service-opper-key',
      PLATFORM_LLM_MODEL_CHAT: 'qwen/qwen3.8-flash',
      PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
      PLATFORM_LLM_PROVIDER: 'opper',
    })
  })

  afterEach(() => {
    for (const name of ['PLATFORM_LLM_BASE_URL', 'PLATFORM_LLM_API_KEY', 'PLATFORM_LLM_MODEL_CHAT', 'PLATFORM_LLM_MODEL_EMBEDDING', 'PLATFORM_LLM_PROVIDER']) {
      delete platformEnv[name]
    }
  })

  it('BYOK runs speech-to-text on the saved endpoint', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    const fetchMock = vi.fn(async () =>
      response(true, 200, { text: 'from db', usage: { cost: 0.001 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    mockSequentialDbLimitResults(
      [{ provider: 'endpoint' }],
      [
        {
          provider: 'endpoint',
          baseUrl: 'https://db-endpoint.example/v3/compat',
          apiKey: 'db-key',
          apiKeyEncrypted: null,
          modelChat: null,
          modelEmbedding: null,
        },
      ],
    )
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(String(fetchMockUrl(fetchMock, 0))).toBe(
      'https://db-endpoint.example/v3/audio/transcriptions',
    )
    const auth = fetchMockInit(fetchMock, 0)?.headers as Record<string, string>
    expect(auth.Authorization).toBe('Bearer db-key')
  })

  it('BYOK falls back to the LLM_BASE_URL + LLM_API_KEY endpoint when no DB credentials', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://env-endpoint.example/v3/compat'
    mockEnv.LLM_API_KEY = 'env-key'
    const fetchMock = vi.fn(async () =>
      response(true, 200, { text: 'from env', usage: { cost: 0.001 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(String(fetchMockUrl(fetchMock, 0))).toBe(
      'https://env-endpoint.example/v3/audio/transcriptions',
    )
    const auth = fetchMockInit(fetchMock, 0)?.headers as Record<string, string>
    expect(auth.Authorization).toBe('Bearer env-key')
  })

  it('eigenInference speech-to-text runs on the platform AI key (Opper, EU: Voxtral)', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    const fetchMock = vi.fn(async () =>
      response(true, 200, { text: 'platform', usage: { cost: 0.001 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(String(fetchMockUrl(fetchMock, 0))).toBe('https://api.opper.ai/v3/audio/transcriptions')
    const auth = fetchMockInit(fetchMock, 0)?.headers as Record<string, string>
    expect(auth.Authorization).toBe('Bearer service-opper-key')
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body.model).toBe('mistral/voxtral-mini-transcribe-3-0')
    expect(body).not.toHaveProperty('input_audio')
  })

  it("the company's own key routes speech by the id its endpoint lists: Voxtral's Opper route, Opper's JSON data-URL shape", async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    const fetchMock = vi.fn(async () =>
      response(true, 200, { text: 'hello', usage: { cost: 0.001 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const out = await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1, 2, 3]), format: 'webm', language: 'en' },
    })
    expect((out as { text: string }).text).toBe('hello')
    expect(String(fetchMockUrl(fetchMock, 0))).toBe('https://byok.example/v3/audio/transcriptions')
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body).toEqual({
      model: 'mistral/voxtral-mini-transcribe-3-0',
      audio: `data:audio/webm;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
      language: 'en',
    })
    expect(body).not.toHaveProperty('input_audio')
  })

  it("the vocabulary prompt is not sent on Opper's transcription body, and never as a forced language (own key)", async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    const fetchMock = vi.fn(async () => response(true, 200, { text: 'hallo', usage: { cost: 0.001 } }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm', prompt: 'Names that may come up: Ony.' },
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(body).not.toHaveProperty('prompt')
    expect(body).not.toHaveProperty('provider')
    expect(body).not.toHaveProperty('language')
  })

  it("an own provider's speech runs over OpenAI v1 with whichever model the company chose; none chosen fails loud", async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://ai.example/v1'
    endpointListed.clear()
    for (const m of MODEL_POOL) if (m.routes.endpoint) endpointListed.add(m.routes.endpoint)
    const fetchMock = vi.fn(async () => response(true, 200, { text: 'hello' }))
    vi.stubGlobal('fetch', fetchMock)
    const call = () => llmCreateTranscription({ task: 'speech.stt', userId: 'u1', audio: { bytes: new Uint8Array([1]), format: 'webm' } })
    const err = await call().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect((err as Error).message).toMatch(/No model is chosen for speech to text/)
    expect(fetchMock).not.toHaveBeenCalled()

    companyPicks.stt = 'whisper-1'
    await call()
    expect(String(fetchMockUrl(fetchMock, 0))).toBe('https://ai.example/v1/audio/transcriptions')
    const form = fetchMockInit(fetchMock, 0).body as unknown as FormData
    expect(form.get('model')).toBe('whisper-1')
    expect(form.get('file')).toBeInstanceOf(Blob)
    companyPicks.stt = null
  })

  it('logs STT cost from usage.cost in activity (eigenInference: provider platform)', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    const fetchMock = vi.fn(async () =>
      response(true, 200, { text: 'hello', usage: { cost: 0.0035 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1, 2, 3]), format: 'webm' },
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        provider: 'platform',
        operation: expect.stringContaining('llm.stt.success'),
        baseCostUsd: 0.0035,
        gatewayHost: 'api.opper.ai',
      }),
    )
  })

  it('STT retries on HTTP error then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(false, 503, { error: 'busy' }))
      .mockResolvedValueOnce(response(true, 200, { text: 'retry ok', usage: { cost: 0.001 } }))
    vi.stubGlobal('fetch', fetchMock)
    const out = await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect((out as { text: string }).text).toBe('retry ok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: expect.stringContaining('llm.stt.error(attempt=1') }),
    )
  })

  it('STT fails after three HTTP errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(false, 502, { error: 'bad gateway' })),
    )
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/LLM STT HTTP 502/)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('STT handles non-json error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 400,
            text: async () => 'invalid audio',
          }) as unknown as Response,
      ),
    )
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/LLM STT HTTP 400/)
  })

  it('STT throws fallback error when fetch rejects non-error value', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject('stt-boom')),
    )
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/failed after 3 attempts/)
  })

  it('STT parses transcript from choices message content', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, {
        choices: [{ message: { content: 'from choices' } }],
        usage: { cost: 0.002 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ context: 'from choices' }),
    )
  })

  it('STT uses transcript preview context when cost is present but text field is absent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          choices: [{ message: { content: 'heard this' } }],
          usage: { cost: 0.002 },
        }),
      ),
    )
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ context: 'heard this', baseCostUsd: 0.002 }),
    )
  })

  it('STT logs fallback context when transcript text is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { usage: {} })),
    )
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        context: 'stt:mistral/voxtral-mini-transcribe-3-0 (usage cost missing from gateway)',
      }),
    )
  })

  it('BYOK STT fails when LLM_BASE_URL is missing and no endpoint is saved', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = ''
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/LLM_BASE_URL/)
  })

  it('BYOK STT fails when LLM_API_KEY is missing and no endpoint is saved', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_API_KEY = ''
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/LLM_API_KEY/)
  })

  it('eigenInference STT without PLATFORM_LLM_* fails loud; a leftover SERVICE_API_KEY_OPENROUTER is never read', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
    delete platformEnv.PLATFORM_LLM_BASE_URL
    delete platformEnv.PLATFORM_LLM_API_KEY
    delete platformEnv.PLATFORM_LLM_MODEL_CHAT
    delete platformEnv.PLATFORM_LLM_MODEL_EMBEDDING
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/eigenInference is not connected on this server/)
  })

  it('STT aborts when its own budget LLM_STT_TIMEOUT_MS elapses, and a timed-out attempt is not sent again (wish 671fb8e9)', async () => {
    mockEnv.LLM_STT_TIMEOUT_MS = '1'
    vi.stubGlobal('fetch', fetchThatWaitsForAbort())
    try {
      await expect(
        llmCreateTranscription({
          task: 'speech.stt',
          userId: 'u1',
          audio: { bytes: new Uint8Array([1]), format: 'webm' },
        }),
      ).rejects.toThrow(/LLM STT request timed out after 1ms/)
      // the provider is queued: two more identical waits only triple the time before the caller can retry the chunk
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      delete mockEnv.LLM_STT_TIMEOUT_MS
    }
  })

  it('STT is not held to the chat budget LLM_REQUEST_TIMEOUT_MS: a slow speech provider still answers (wish 671fb8e9)', async () => {
    mockEnv.LLM_REQUEST_TIMEOUT_MS = '1'
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(response(true, 200, { text: 'slow but fine', usage: { cost: 0 } })), 20),
          ),
      ),
    )
    try {
      const out = await llmCreateTranscription({
        task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      })
      expect((out as { text: string }).text).toBe('slow but fine')
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      delete mockEnv.LLM_REQUEST_TIMEOUT_MS
    }
  })

  it('LLM_STT_TIMEOUT_MS that is not a positive number fails loud', async () => {
    mockEnv.LLM_STT_TIMEOUT_MS = 'soon'
    vi.stubGlobal('fetch', vi.fn())
    try {
      await expect(
        llmCreateTranscription({
          task: 'speech.stt',
          userId: 'u1',
          audio: { bytes: new Uint8Array([1]), format: 'webm' },
        }),
      ).rejects.toThrow(/LLM_STT_TIMEOUT_MS must be a positive number/)
    } finally {
      delete mockEnv.LLM_STT_TIMEOUT_MS
    }
  })
})

describe('llm client: no self-hosted service account (removed in CB1)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    // the removed pairs, still set on an old server: never read
    mockEnv.SERVICE_API_KEY_EUROUTER = 'service-eurouter-key'
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    mockEnv.OPENROUTER_BASE_URL = 'https://openrouter.example/api/v1'
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
  })

  it('eigenInference without PLATFORM_LLM_* fails loud, telling the owner what to do, and sends nothing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const chat = llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    await expect(chat).rejects.toBeInstanceOf(LlmNotConfiguredError)
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/eigenInference is not connected on this server/)
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'x' })).rejects.toThrow(/eigenInference is not connected/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the message never names the removed env pairs ("Platform EUrouter not configured" is gone by design)', async () => {
    mockSequentialDbLimitResults([{ provider: 'openrouter' }])
    const err = await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }).catch((e: unknown) => e)
    expect(String(err)).not.toMatch(/SERVICE_API_KEY|LLM_BASE_URL|OPENROUTER_BASE_URL|Platform EUrouter/)
  })
})

describe('llm client platform AI from hosting (PLATFORM_LLM_*)', () => {
  const PLATFORM_AI = {
    PLATFORM_LLM_BASE_URL: 'https://platform-llm.example/v3/compat/',
    PLATFORM_LLM_API_KEY: 'sk-platform',
    PLATFORM_LLM_MODEL_CHAT: 'qwen/qwen3.8-flash',
    PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
    // eigenInference is Opper only (owner 2026-12-16).
    PLATFORM_LLM_PROVIDER: 'opper',
  }
  const env = mockEnv as Record<string, string | undefined>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockSequentialDbLimitResults()
    // A hosted box: the platform AI only, no service-account keys.
    mockEnv.LLM_BASE_URL = ''
    mockEnv.LLM_API_KEY = ''
    mockEnv.SERVICE_API_KEY_EUROUTER = ''
    mockEnv.SERVICE_API_KEY_OPENROUTER = ''
    mockEnv.LLM_MODEL_CHAT = ''
    mockEnv.LLM_MODEL_EMBEDDING = ''
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    Object.assign(env, PLATFORM_AI)
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
  })

  afterEach(() => {
    for (const name of Object.keys(PLATFORM_AI)) delete env[name]
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_API_KEY = 'key-1'
    mockEnv.SERVICE_API_KEY_EUROUTER = 'service-eurouter-key'
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
  })

  it('eigenInference chat goes to the platform AI endpoint with its key and the company chat slot (PLATFORM_LLM_MODEL_CHAT is not read), cost logged', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1, cost: 0.0042 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://platform-llm.example/v3/compat/chat/completions')
    const init = fetchMockInit(fetchMock, 0)
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-platform')
    const body = JSON.parse(String(init?.body)) as { model?: string; rule_id?: string }
    expect(body.model).toBe('mistral/deepseek-v4-1-flash-1017')
    expect(body.rule_id).toBeUndefined()
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        provider: 'platform',
        gatewayHost: 'platform-llm.example',
        baseCostUsd: 0.0042,
      }),
    )
  })

  it("the company's own endpoint gets no reasoning field, so a thinking model keeps its whole allowance", async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://byok-gw.example/v1'
    mockEnv.LLM_API_KEY = 'byok-key'
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { prompt_tokens: 1, cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'brain.relation_extraction', userId: 'u1', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1000 })
    await llmChatCompletion({ task: 'coworkers.turn', userId: 'u1', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1000 })
    const allowance = MODEL_POOL.find((m) => m.id === POOL_CHAT)!.reasoningBudget!
    for (const i of [0, 1]) {
      const body = JSON.parse(String(fetchMockInit(fetchMock, i)?.body)) as Record<string, unknown>
      expect(body).toMatchObject({ model: POOL_CHAT, max_tokens: 1000 + allowance })
      expect(body).not.toHaveProperty('reasoning')
      expect(body).not.toHaveProperty('reasoning_effort')
    }
  })

  it('the platform AI is the platform path even when the active-provider row says openrouter', async () => {
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    mockSequentialDbLimitResults([{ provider: 'openrouter' }])
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://platform-llm.example/v3/compat/chat/completions')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe(
      'Bearer sk-platform',
    )
  })

  it('embeddings pin the embedding model the hosting provisioned (PLATFORM_LLM_MODEL_EMBEDDING)', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { data: [{ embedding: [0.1, 0.2] }], usage: { cost: 0.0001 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://platform-llm.example/v3/compat/embeddings')
    const body = JSON.parse(String(fetchMockInit(fetchMock, 0)?.body)) as { model?: string }
    expect(body.model).toBe('ovhcloud/Qwen3-Embedding-8B')
  })

  it('describes the platform AI as the chat model (billing platform)', async () => {
    await expect(describeChatModel('u1')).resolves.toEqual({
      provider: 'platform',
      // eigenInference is Opper-only (a2624265): the chat model is the pool pick's Opper route.
      model: 'mistral/deepseek-v4-1-flash-1017',
      billing: 'platform',
      gatewayHost: 'platform-llm.example',
    })
  })

  it('a user who chose BYOK still runs on their own key, not the platform AI', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://byok-gw.example/v1'
    mockEnv.LLM_API_KEY = 'byok-key'
    mockEnv.LLM_MODEL_CHAT = 'byok-model'
    const fetchMock = vi.fn(async () => response(true, 200, { choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://byok-gw.example/v1/chat/completions')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe(
      'Bearer byok-key',
    )
  })

  it('platform credits speech-to-text runs on the platform AI key (a hosted box has no service account), cost logged as platform', async () => {
    mockEnv.OPENROUTER_BASE_URL = ''
    const fetchMock = vi.fn(async () => response(true, 200, { text: 'hallo', usage: { cost: 0.00007 } }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://platform-llm.example/v3/audio/transcriptions')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe(
      'Bearer sk-platform',
    )
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ provider: 'platform', gatewayHost: 'platform-llm.example' }),
    )
    mockEnv.OPENROUTER_BASE_URL = 'https://openrouter.example/api/v1'
  })

  it('the platform AI wins over a service-account key for speech too', async () => {
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    const fetchMock = vi.fn(async () => response(true, 200, { text: 'x', usage: { cost: 0.001 } }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe(
      'Bearer sk-platform',
    )
  })

  it('a partial platform AI fails speech loud too, never the service account', async () => {
    delete env.PLATFORM_LLM_API_KEY
    mockEnv.SERVICE_API_KEY_OPENROUTER = 'service-openrouter-key'
    vi.stubGlobal('fetch', vi.fn())
    await expect(
      llmCreateTranscription({
      task: 'speech.stt',
        userId: 'u1',
        audio: { bytes: new Uint8Array([1]), format: 'webm' },
      }),
    ).rejects.toThrow(/PLATFORM_LLM_API_KEY is not set/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a partial platform AI fails loud instead of falling back to another path', async () => {
    delete env.PLATFORM_LLM_MODEL_CHAT
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.SERVICE_API_KEY_EUROUTER = 'service-eurouter-key'
    vi.stubGlobal('fetch', vi.fn())
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/PLATFORM_LLM_MODEL_CHAT is not set/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('eigenInference on Opper (PLATFORM_LLM_PROVIDER=opper)', () => {
  const OPPER = {
    PLATFORM_LLM_BASE_URL: 'https://api.opper.ai/v3/compat',
    PLATFORM_LLM_API_KEY: 'sk-opper',
    PLATFORM_LLM_MODEL_CHAT: '~deepseek/deepseek-flash-latest',
    PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
    PLATFORM_LLM_PROVIDER: 'opper',
  }
  const env = mockEnv as Record<string, string | undefined>
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } })
  const sent = (fetchMock: ReturnType<typeof vi.fn>, i = 0) => JSON.parse(String(fetchMockInit(fetchMock, i)?.body)) as Record<string, unknown>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockSequentialDbLimitResults()
    mockEnv.LLM_MODEL_CHAT = ''
    mockEnv.LLM_MODEL_EMBEDDING = ''
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    Object.assign(env, OPPER)
    Object.assign(companyPicks, { chat: null, stt: null, tts: null, decision: null })
    pinnedEmbedding.model = null
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(false)
  })

  afterEach(() => {
    for (const name of Object.keys(OPPER)) delete env[name]
    Object.assign(companyPicks, { chat: null, stt: null, tts: null, decision: null })
    pinnedEmbedding.model = null
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
  })

  it("chat sends Opper's EU id for the slot's pool model, no session_id, cost from usage.cost", async () => {
    const fetchMock = vi.fn(async () => json({ usage: { prompt_tokens: 3, cost: 0.0002 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }], aiSessionId: 'conv-1' })
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://api.opper.ai/v3/compat/chat/completions')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe('Bearer sk-opper')
    const body = sent(fetchMock)
    expect(body.model).toBe('mistral/deepseek-v4-1-flash-1017')
    expect(body.session_id).toBeUndefined()
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ provider: 'platform', gatewayHost: 'api.opper.ai', baseCostUsd: 0.0002 }),
    )
  })

  it('a pool model keeps its traits under its Opper id (no temperature)', async () => {
    const fetchMock = vi.fn(async () => json({ usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }], temperature: 0.2, modelOverride: 'vendor/fixed-temperature' })
    expect(sent(fetchMock)).toMatchObject({ model: 'eu-host/fixed-temperature' })
    expect(sent(fetchMock).temperature).toBeUndefined()
  })

  it("a co-worker's own pool model goes out under its Opper id", async () => {
    const fetchMock = vi.fn(async () => json({ usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }], modelOverride: 'qwen/qwen3.8-flash' })
    expect(sent(fetchMock).model).toBe('alibaba:eu/qwen3.8-flash')
  })

  it('keeps a conversation on one Opper upstream: prompt_cache_key + X-Session-Affinity from the caller session, none without one', async () => {
    const fetchMock = vi.fn(async () => json({ usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }], aiSessionId: 'conv-7' })
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] })
    expect(sent(fetchMock, 0).prompt_cache_key).toBe('conv-7')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>)['X-Session-Affinity']).toBe('conv-7')
    expect(sent(fetchMock, 1)).not.toHaveProperty('prompt_cache_key')
    expect(fetchMockInit(fetchMock, 1)?.headers as Record<string, string>).not.toHaveProperty('X-Session-Affinity')
  })

  it("sends the task's reasoning level as reasoning_effort and sizes max_tokens by it (thinking is billed as output)", async () => {
    const fetchMock = vi.fn(async () => json({ usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'brain.entity_extraction', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4000 })
    await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4000 })
    await llmChatCompletion({ userId: 'u1', task: 'website.app_diagnose', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4000 })
    expect(sent(fetchMock, 0)).toMatchObject({ reasoning_effort: 'none', max_tokens: 4000 })
    expect(sent(fetchMock, 1)).toMatchObject({ reasoning_effort: 'low', max_tokens: 4000 + LOW_REASONING_ALLOWANCE })
    // model-default: nothing sent, the model's whole thinking allowance on top.
    const deepseekBudget = MODEL_POOL.find((m) => m.id === '~deepseek/deepseek-flash-latest')!.reasoningBudget!
    expect(sent(fetchMock, 2)).not.toHaveProperty('reasoning_effort')
    expect(sent(fetchMock, 2).max_tokens).toBe(4000 + deepseekBudget)
    for (const i of [0, 1, 2]) expect(sent(fetchMock, i)).not.toHaveProperty('reasoning')
  })

  it('sends no reasoning effort to a pool model that does not take one there (Mistral: no thinking; Qwen: unverified)', async () => {
    const fetchMock = vi.fn(async () => json({ usage: { cost: 0.001 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ userId: 'u1', task: 'brain.entity_extraction', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4000, modelOverride: 'mistralai/mistral-large-4-0' })
    await llmChatCompletion({ userId: 'u1', task: 'brain.entity_extraction', messages: [{ role: 'user', content: 'hi' }], maxTokens: 4000, modelOverride: 'qwen/qwen3.8-flash' })
    expect(sent(fetchMock, 0)).not.toHaveProperty('reasoning_effort')
    expect(sent(fetchMock, 0).max_tokens).toBe(4000)
    // Qwen thinks at its default, so it keeps its whole allowance.
    const qwenBudget = MODEL_POOL.find((m) => m.id === 'qwen/qwen3.8-flash')!.reasoningBudget!
    expect(sent(fetchMock, 1)).not.toHaveProperty('reasoning_effort')
    expect(sent(fetchMock, 1).max_tokens).toBe(4000 + qwenBudget)
  })

  it('a streamed call sends the reasoning level too', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, { choices: [], usage: { cost: 0.001 } }, '[DONE]']),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletionStream({ userId: 'u1', task: 'email.owl_compose', messages: [{ role: 'user', content: 'write' }], maxTokens: 2000, onDelta: () => {} })
    expect(sent(fetchMock)).toMatchObject({ stream: true, reasoning_effort: 'low', max_tokens: 2000 + LOW_REASONING_ALLOWANCE })
  })

  it('does not send a request again that failed with a non-transient 4xx', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'bad request' }), { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/LLM HTTP 400/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('still retries a rate limit (429) up to three attempts', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'slow down' }), { status: 429 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/LLM HTTP 429/)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('describes the chat model as Opper routes it', async () => {
    await expect(describeChatModel('u1')).resolves.toMatchObject({ provider: 'platform', model: 'mistral/deepseek-v4-1-flash-1017', gatewayHost: 'api.opper.ai' })
  })

  it('embeddings: the pinned pool model under its Opper id, 1536 dimensions, cost from the x-opper-cost header', async () => {
    const long = Array.from({ length: 4096 }, (_, i) => (i < 1536 ? 0.5 : 0.01))
    const fetchMock = vi.fn(async () => json({ data: [{ embedding: long }] }, { 'x-opper-cost': '0.0000123' }))
    vi.stubGlobal('fetch', fetchMock)
    const out = (await llmCreateEmbeddings({ userId: 'u1', task: 'brain.retrieval_embedding', input: 'hello' })) as { data: Array<{ embedding: number[] }> }
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://api.opper.ai/v3/compat/embeddings')
    expect(sent(fetchMock)).toMatchObject({ model: 'ovhcloud/Qwen3-Embedding-8B', dimensions: 1536 })
    // still the pool model's Matryoshka handling (by pool id, not the wire id)
    expect(out.data[0]!.embedding).toHaveLength(1536)
    expect(logActivityCallMock).toHaveBeenCalledWith(expect.anything(), 'u1', expect.objectContaining({ baseCostUsd: 0.0000123 }))
  })

  it('embeddings: an install pinned to a model outside the pool fails loud on eigenInference and sends nothing', async () => {
    pinnedEmbedding.model = 'vendor/retired-embedding'
    vi.stubGlobal('fetch', vi.fn())
    const err = await llmCreateEmbeddings({ userId: 'u1', task: 'brain.retrieval_embedding', input: 'hello' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect((err as Error).message).toMatch(/"vendor\/retired-embedding", which eigenInference does not run/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("speech to text: Opper's /v3/audio/transcriptions, JSON data-URL audio, Voxtral, cost from usage.cost", async () => {
    const fetchMock = vi.fn(async () => json({ id: 't1', model: 'mistral/voxtral-mini-transcribe-3-0', text: 'Hallo Welt', duration: 1.2, usage: { cost: 0.00004, seconds: 1.2 } }))
    vi.stubGlobal('fetch', fetchMock)
    const out = (await llmCreateTranscription({
      userId: 'u1',
      task: 'speech.stt',
      audio: { bytes: new Uint8Array([1, 2, 3]), format: 'webm', language: 'de', prompt: 'Kindred' },
    })) as { text: string }
    expect(out.text).toBe('Hallo Welt')
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://api.opper.ai/v3/audio/transcriptions')
    expect((fetchMockInit(fetchMock, 0)?.headers as Record<string, string>).Authorization).toBe('Bearer sk-opper')
    expect(sent(fetchMock)).toEqual({
      model: 'mistral/voxtral-mini-transcribe-3-0',
      audio: `data:audio/webm;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
      language: 'de',
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ provider: 'platform', gatewayHost: 'api.opper.ai', baseCostUsd: 0.00004 }),
    )
  })

  it("speech to text: a stored pick is ignored on eigenInference, Voxtral runs (picks are for the company's own key)", async () => {
    companyPicks.stt = 'vendor/some-other-stt'
    const fetchMock = vi.fn(async () => json({ id: 't1', text: 'ok', usage: { cost: 0.00001 } }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateTranscription({ userId: 'u1', task: 'speech.stt', audio: { bytes: new Uint8Array([1]), format: 'webm' } })
    expect(sent(fetchMock).model).toBe('mistral/voxtral-mini-transcribe-3-0')
  })

  it("text to speech: Opper's /v3/audio/speech, Voxtral in its default voice (no Qwen voice), mp3 bytes, cost logged", async () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 7])
    const fetchMock = vi.fn(async () =>
      json({ id: 's1', model: 'mistral/voxtral-mini-tts-3-0', audio: { b64_json: Buffer.from(mp3).toString('base64'), mime_type: 'audio/mpeg' }, usage: { cost: 0.0003, characters: 5 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const bytes = await llmCreateSpeech({ userId: 'u1', task: 'speech.tts', voice: 'longanhuan_v3.6', text: 'Hallo' })
    expect([...bytes]).toEqual([...mp3])
    expect(fetchMockUrl(fetchMock, 0)).toBe('https://api.opper.ai/v3/audio/speech')
    expect(sent(fetchMock)).toEqual({ model: 'mistral/voxtral-mini-tts-3-0', input: 'Hallo' })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ provider: 'platform', gatewayHost: 'api.opper.ai', baseCostUsd: 0.0003 }),
    )
  })

  it('text to speech: an answer without audio fails loud', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ id: 's1', usage: { cost: 0.0003 } })))
    await expect(llmCreateSpeech({ userId: 'u1', task: 'speech.tts', voice: 'x', text: 'Hallo' })).rejects.toThrow(/no audio/)
  })

  describe('the box usage tag (PLATFORM_LLM_USAGE_TAG, fleet platformAi.usageTag)', () => {
    const headersOf = (fetchMock: ReturnType<typeof vi.fn>, i = 0) => fetchMockInit(fetchMock, i)?.headers as Record<string, string>
    afterEach(() => {
      delete env.PLATFORM_LLM_USAGE_TAG
    })

    it('chat and embeddings carry X-Opper-Tags: ee_box:<tag>', async () => {
      env.PLATFORM_LLM_USAGE_TAG = 'box-7'
      const chat = vi.fn(async () => json({ usage: { cost: 0.0002 }, choices: [] }))
      vi.stubGlobal('fetch', chat)
      await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] })
      expect(headersOf(chat)['X-Opper-Tags']).toBe('ee_box:box-7')
      const emb = vi.fn(async () => json({ data: [{ embedding: Array.from({ length: 1536 }, () => 0.1) }] }, { 'x-opper-cost': '0.0000123' }))
      vi.stubGlobal('fetch', emb)
      await llmCreateEmbeddings({ userId: 'u1', task: 'brain.retrieval_embedding', input: 'hello' })
      expect(headersOf(emb)['X-Opper-Tags']).toBe('ee_box:box-7')
    })

    it('speech to text and text to speech take no tags (Opper documents none there)', async () => {
      env.PLATFORM_LLM_USAGE_TAG = 'box-7'
      const stt = vi.fn(async () => json({ text: 'Hallo', usage: { cost: 0.00004 } }))
      vi.stubGlobal('fetch', stt)
      await llmCreateTranscription({ userId: 'u1', task: 'speech.stt', audio: { bytes: new Uint8Array([1]), format: 'webm' } })
      expect(headersOf(stt)['X-Opper-Tags']).toBeUndefined()
      const tts = vi.fn(async () => json({ audio: { b64_json: Buffer.from([1]).toString('base64') }, usage: { cost: 0.0003 } }))
      vi.stubGlobal('fetch', tts)
      await llmCreateSpeech({ userId: 'u1', task: 'speech.tts', voice: 'x', text: 'Hallo' })
      expect(headersOf(tts)['X-Opper-Tags']).toBeUndefined()
    })

    it('no tag set: no X-Opper-Tags header', async () => {
      const chat = vi.fn(async () => json({ usage: { cost: 0.0002 }, choices: [] }))
      vi.stubGlobal('fetch', chat)
      await llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] })
      expect(headersOf(chat)['X-Opper-Tags']).toBeUndefined()
    })

    it('eigenInference on OpenRouter is refused before any request (Opper only, owner 2026-12-16)', async () => {
      env.PLATFORM_LLM_USAGE_TAG = 'box-7'
      env.PLATFORM_LLM_PROVIDER = 'openrouter'
      env.PLATFORM_LLM_BASE_URL = 'https://openrouter.ai/api/v1'
      const chat = vi.fn(async () => json({ usage: { cost: 0.0002 }, choices: [] }))
      vi.stubGlobal('fetch', chat)
      await expect(
        llmChatCompletion({ userId: 'u1', task: 'assistant.turn', messages: [{ role: 'user', content: 'hi' }] }),
      ).rejects.toThrow(/PLATFORM_LLM_PROVIDER "openrouter"/)
      expect(chat).not.toHaveBeenCalled()
    })
  })

  it('a base that is not Opper\'s …/compat API fails speech loud instead of guessing the audio path', async () => {
    env.PLATFORM_LLM_BASE_URL = 'https://api.opper.ai/v3'
    vi.stubGlobal('fetch', vi.fn())
    await expect(
      llmCreateTranscription({ userId: 'u1', task: 'speech.stt', audio: { bytes: new Uint8Array([1]), format: 'webm' } }),
    ).rejects.toThrow(/\/compat/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('llm client BYOK DB credentials', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
  })

  it('loads encrypted api key from DB via decryptTenantValue', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockSequentialDbLimitResults(
      [{ provider: 'endpoint' }],
      [
        {
          provider: 'endpoint',
          baseUrl: 'https://db-gateway.example/v1',
          apiKey: 'placeholder',
          apiKeyEncrypted: 'enc-blob',
          modelChat: 'db-chat-model',
          modelEmbedding: 'db-embed-model',
        },
      ],
    )
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect(decryptTenantValueMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', ciphertext: 'enc-blob' }),
    )
    const auth = fetchMockInit(fetchMock, 0)?.headers as Record<string, string>
    expect(auth.Authorization).toBe('Bearer decrypted-key')
    expect(String(fetchMockUrl(fetchMock, 0))).toBe(
      'https://db-gateway.example/v1/chat/completions',
    )
  })

  it('falls back to env credentials when DB row is incomplete', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://env-gateway.example/v1'
    mockEnv.LLM_API_KEY = 'env-key'
    mockSequentialDbLimitResults(
      [{ provider: 'endpoint' }],
      [
        {
          provider: 'endpoint',
          baseUrl: null,
          apiKey: 'db-key',
          apiKeyEncrypted: null,
          modelChat: null,
          modelEmbedding: null,
        },
      ],
    )
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect(String(fetchMockUrl(fetchMock, 0))).toBe(
      'https://env-gateway.example/v1/chat/completions',
    )
  })

  it('rejects the Docker placeholder base URL of the environment endpoint before any request', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://example.com/v1'
    mockEnv.LLM_API_KEY = 'env-key'
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [])
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/Docker placeholder/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a provider other than the endpoint with no saved row fails loud (no environment form)', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    mockEnv.LLM_BASE_URL = 'https://env-gateway.example/v1'
    mockEnv.LLM_API_KEY = 'env-key'
    mockSequentialDbLimitResults([{ provider: 'groq' }], [])
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      llmChatCompletion({ userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toBeInstanceOf(LlmNotConfiguredError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('llm client endpoint routing (the endpoint runs the company slots)', () => {
  function endpointRow(overrides: Record<string, unknown> = {}) {
    return {
      provider: 'endpoint',
      baseUrl: 'https://db-endpoint.example/api/v1',
      apiKey: 'db-key',
      apiKeyEncrypted: null,
      modelChat: null,
      modelEmbedding: null,
      ...overrides,
    }
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_MODEL_CHAT = ''
    mockEnv.LLM_MODEL_EMBEDDING = ''
    companyPicks.chat = null
    pinnedEmbedding.model = null
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
  })

  afterEach(() => {
    companyPicks.chat = null
    pinnedEmbedding.model = null
  })

  it("chat sends the company's chat slot, not the credential's saved free-text model", async () => {
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow({ modelChat: 'vendor/chat-model' })])
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string; rule_id?: string }
    expect(body.model).toBe('~deepseek/deepseek-flash-latest')
    expect(body.rule_id).toBeUndefined()
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ provider: 'endpoint', gatewayHost: 'db-endpoint.example' }),
    )
  })

  it('chat sends the model the company picked for the slot', async () => {
    companyPicks.chat = 'qwen/qwen3.8-flash'
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow()])
    const fetchMock = vi.fn(async () => response(true, 200, { choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe('qwen/qwen3.8-flash')
  })

  it('runs any model the company chose, sent exactly as chosen (owner, 2026-12-22)', async () => {
    companyPicks.chat = 'vendor/any-model'
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow()])
    const fetchMock = vi.fn(async () => response(true, 200, { choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe('vendor/any-model')
  })

  it('embeddings keep the model the install embedded with so far (pinned once), when it is in the pool', async () => {
    mockSequentialDbLimitResults(
      [{ provider: 'endpoint' }],
      [endpointRow({ modelEmbedding: 'qwen/qwen3-embedding-8b' })],
    )
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { total_tokens: 1 }, data: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }
    expect(body.model).toBe('qwen/qwen3-embedding-8b')
  })

  it('embeddings with no model anywhere pin the pool’s pick', async () => {
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow()])
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { total_tokens: 1 }, data: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe(
      'qwen/qwen3-embedding-8b',
    )
  })

  it('a pinned embedding model wins over whatever the key has saved', async () => {
    pinnedEmbedding.model = 'qwen/qwen3-embedding-8b'
    // the key's saved model is not even in the pool: the pin decides, the saved model is never read
    mockSequentialDbLimitResults(
      [{ provider: 'endpoint' }],
      [endpointRow({ modelEmbedding: 'vendor/other-embedding' })],
    )
    const fetchMock = vi.fn(async () => response(true, 200, { usage: { total_tokens: 1 }, data: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe(
      'qwen/qwen3-embedding-8b',
    )
  })

  it("on an endpoint that lists Opper's ids, chat sends the Opper route of the slot's pool model", async () => {
    endpointListed.clear()
    for (const m of MODEL_POOL) if (m.routes.opper) endpointListed.add(m.routes.opper)
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow({ baseUrl: 'https://api.opper.ai/v3/compat' })])
    const fetchMock = vi.fn(async () => response(true, 200, { choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe('mistral/deepseek-v4-1-flash-1017')
  })

  it('a pick the endpoint does not list fails loud and sends nothing (never swapped for another)', async () => {
    companyPicks.chat = 'qwen/qwen3.8-flash'
    endpointListed.clear()
    endpointListed.add('~deepseek/deepseek-flash-latest')
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow()])
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const err = await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hi' }] }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect((err as Error).message).toMatch(/Your endpoint does not list "qwen\/qwen3.8-flash" for chat/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('embeds with the model the install used so far, whichever it is', async () => {
    mockSequentialDbLimitResults([{ provider: 'endpoint' }], [endpointRow({ modelEmbedding: 'vendor/embed-model' })])
    const fetchMock = vi.fn(async () => response(true, 200, { data: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })
    expect((JSON.parse(fetchMockInit(fetchMock, 0).body as string) as { model: string }).model).toBe('vendor/embed-model')
  })
})

describe('llm client response parsing and options', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
  })

  it('chat sends the given maxTokens, plus the allowance of a model that thinks', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
      maxTokens: 256,
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      max_tokens?: number
    }
    expect(body.max_tokens).toBe(256 + POOL_THINKING)
  })

  it('chat sends a bounded default max_tokens when omitted (avoids full-context reservation)', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
    })
    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      max_tokens?: number
    }
    expect(body.max_tokens).toBe(DEFAULT_CHAT_MAX_TOKENS + POOL_THINKING)
    expect(DEFAULT_CHAT_MAX_TOKENS).toBeLessThan(100_000)
  })

  it('chat logs empty response text for non-text message content', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 1 },
          choices: [{ message: { content: { notText: true } } }],
        }),
      ),
    )
    await llmChatCompletion({
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
      task: 'memory.split_capture',
    })
    expect(logSpy).toHaveBeenCalledWith('[llm.chat:memory.split_capture] response attempt 1:\n')
    logSpy.mockRestore()
  })

  it('chat logs array content parts from gateway response', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 1 },
          choices: [
            {
              message: {
                content: [{ text: 'part-one' }, 'part-two', { text: 42 }, null],
              },
            },
          ],
        }),
      ),
    )
    await llmChatCompletion({
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
      task: 'memory.split_capture',
    })
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('[llm.chat:memory.split_capture] response attempt 1:\npart-onepart-two'),
    )
    logSpy.mockRestore()
  })

  it('chat succeeds on second attempt after first failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(false, 429, { error: 'rate limited' }))
      .mockResolvedValueOnce(
        response(true, 200, {
          usage: { prompt_tokens: 1 },
          choices: [{ message: { content: 'ok' } }],
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: 'llm.chat.chat.error(attempt=1)' }),
    )
  })

  it('chat uses empty context when no user message is present', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] })),
    )
    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'system', content: 'system only' }],
    })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ context: '' }),
    )
  })

  it('embedding logs and previews array input (each text is its own request: embedding-split.ts)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { usage: { total_tokens: 1 }, data: [{ embedding: [0.1], index: 0 }] })),
    )
    await llmCreateEmbeddings({
      task: 'memory.capture_embedding',
      userId: 'u1',
      input: ['short', 'x'.repeat(200)],
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(logSpy).toHaveBeenCalledWith('[llm.embedding] input[0]: short')
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[llm\.embedding\] input\[0\]: x+\.\.\./),
    )
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ context: 'short' }),
    )
    logSpy.mockRestore()
  })

  it('chat logs error context as empty when no user message exists', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(false, 500, { error: 'down' }))
      .mockResolvedValueOnce(response(false, 500, { error: 'down' }))
      .mockResolvedValueOnce(response(false, 500, { error: 'down' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      llmChatCompletion({
        task: 'memory.split_capture',
        userId: 'u1',
        messages: [{ role: 'assistant', content: 'prior answer' }],
      }),
    ).rejects.toThrow(/LLM HTTP 500/)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: 'llm.chat.chat.error(attempt=1)', context: '' }),
    )
  })

  it('embedding logs array input preview on error attempts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(false, 500, { error: 'down' })),
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: ['alpha', 'beta'] })).rejects.toThrow(
      /LLM HTTP 500/,
    )
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: 'llm.embedding.error(attempt=1)', context: 'alpha' }),
    )
  })
})

describe('llm client timeout and rate limit defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_API_KEY = 'key-1'
  })

  it('aborts chat request when LLM_REQUEST_TIMEOUT_MS elapses', async () => {
    mockEnv.LLM_REQUEST_TIMEOUT_MS = '1'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    vi.stubGlobal('fetch', fetchThatWaitsForAbort())
    await expect(
      llmChatCompletion({
        task: 'memory.split_capture',
        userId: 'u1',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toThrow(/LLM request timed out after 1ms/)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('aborts embedding request when LLM_REQUEST_TIMEOUT_MS elapses', async () => {
    mockEnv.LLM_REQUEST_TIMEOUT_MS = '1'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    vi.stubGlobal('fetch', fetchThatWaitsForAbort())
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'hello' })).rejects.toThrow(
      /LLM embedding request timed out after 1ms/,
    )
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('logs embedding request for a single string input', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { usage: { total_tokens: 2 }, data: [] })),
    )
    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: 'x'.repeat(120) })
    expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/\[llm\.embedding\] input: x+\.\.\./))
    logSpy.mockRestore()
  })

  it('logs STT response when body is empty', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    // speech only has EU (Opper) routes: the own endpoint is an Opper-compatible base
    const base = mockEnv.LLM_BASE_URL
    mockEnv.LLM_BASE_URL = 'https://byok.example/v3/compat'
    onTestFinished(() => {
      mockEnv.LLM_BASE_URL = base
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, null)),
    )
    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
    })
    expect(logSpy).toHaveBeenCalledWith('[llm.stt] response attempt 1: (empty response)')
    logSpy.mockRestore()
  })

  it('uses default 1000ms rate limit when env var is empty', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = ''
      mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] })),
      )
      const { llmChatCompletion: chat } = await import('./llm-client')
      const first = chat({ task: 'memory.split_capture', userId: 'u-rate', messages: [{ role: 'user', content: 'a' }] })
      await vi.advanceTimersByTimeAsync(0)
      const second = chat({ task: 'memory.split_capture', userId: 'u-rate', messages: [{ role: 'user', content: 'b' }] })
      await vi.advanceTimersByTimeAsync(1000)
      await first
      await second
      expect(fetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a batch of embeddings takes one slot of the rate limit, not one per text', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = ''
      mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
      mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response(true, 200, { usage: { total_tokens: 1 }, data: [{ embedding: [0.1], index: 0 }] })),
      )
      const { llmCreateEmbeddings: embed } = await import('./llm-client')
      const texts = Array.from({ length: 20 }, (_, i) => `tool ${i}`)
      const first = embed({ task: 'assistant.tool_search_embedding', userId: 'u-batch', input: texts })
      // Well inside one interval (waitFor moves the fake clock as it polls); a slot per text would take 19 s.
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(20), { timeout: 500, interval: 10 })
      // The next call still goes out, one interval after the batch.
      const second = embed({ task: 'assistant.tool_search_embedding', userId: 'u-batch', input: 'query' })
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(21), { timeout: 500, interval: 10 })
      await Promise.all([first, second])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('llm client tool-calling passthrough', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_API_KEY = 'key-1'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
  })

  const chatTools = [
    {
      type: 'function',
      function: {
        name: 'memory.search',
        description: 'Search company memory.',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
      },
    },
  ]

  it('carries tools and tool_choice in the request body when given', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
      tools: chatTools,
      toolChoice: 'auto',
    })

    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      tools?: unknown
      tool_choice?: unknown
    }
    expect(body.tools).toEqual(chatTools)
    expect(body.tool_choice).toBe('auto')
  })

  it('omits tools and tool_choice from the body when not given', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [{ role: 'user', content: 'hello' }],
    })

    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      tools?: unknown
      tool_choice?: unknown
    }
    expect('tools' in body).toBe(false)
    expect('tool_choice' in body).toBe(false)
  })

  it('returns a tool_calls response as-is and still logs the call', async () => {
    const toolCallsBody = {
      usage: { prompt_tokens: 21, completion_tokens: 5, total_tokens: 26 },
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'memory.search', arguments: '{"query":"brand"}' },
              },
            ],
          },
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, toolCallsBody)),
    )

    const raw = await llmChatCompletion({
      userId: 'u1',
      messages: [{ role: 'user', content: 'find brand notes' }],
      tools: chatTools,
      task: 'assistant.turn',
    })

    expect(raw).toEqual(toolCallsBody)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.chat.durable_agent.success(attempt=1)',
        gatewayHost: 'example.test',
      }),
    )
  })

  it('passes tool-role and assistant tool_calls messages through verbatim', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, { usage: { prompt_tokens: 1 }, choices: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await llmChatCompletion({
      task: 'memory.split_capture',
      userId: 'u1',
      messages: [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: 'run it' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_9',
              type: 'function',
              function: { name: 'memory.search', arguments: '{"query":"x"}' },
            },
          ],
        },
        { role: 'tool', content: '{"status":"ok"}', tool_call_id: 'call_9' },
      ],
      tools: chatTools,
    })

    const body = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as {
      messages: Array<{ role: string; content: string; tool_call_id?: string }>
    }
    expect(body.messages).toHaveLength(4)
    expect(body.messages[2]).toEqual({
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'call_9',
          type: 'function',
          function: { name: 'memory.search', arguments: '{"query":"x"}' },
        },
      ],
    })
    // role:'tool' + tool_call_id survive sanitize; JSON content is pretty-printed
    // by the existing embedding-strip sanitizer (equivalent JSON, reformatted).
    expect(body.messages[3]).toEqual({
      role: 'tool',
      content: '{\n  "status": "ok"\n}',
      tool_call_id: 'call_9',
    })
  })
})

/**
 * Memory text stays out of logs and analytics (Contribute 7fa15491). A call whose caller says
 * its text is a person's Memory (`contentOrigin: 'memory'`) keeps its cost, tokens, model and
 * timing — never the text: not in server logs, not in the AI usage log's preview, not in
 * PostHog's `$ai_generation`.
 */
describe('memory content stays out of logs, the AI usage log and PostHog', () => {
  const WORRY = 'I am afraid my cofounder wants to quit'
  const ANSWER = 'You sound worried about your cofounder'
  let consoleSpies: Array<ReturnType<typeof vi.spyOn>> = []

  function logged(): string {
    return JSON.stringify(consoleSpies.flatMap((spy) => spy.mock.calls))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    )
  })

  afterEach(() => {
    for (const spy of consoleSpies) spy.mockRestore()
  })

  it('a memory chat keeps model, tokens and cost but no prompt or answer text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46, cost: 0.002 },
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: ANSWER } }],
        }),
      ),
    )

    await llmChatCompletion({
      userId: 'u1',
      messages: [
        { role: 'system', content: 'Summarise the thought.' },
        { role: 'user', content: WORRY },
      ],
      task: 'memory.enrich_thought_bundle',
      contentOrigin: 'memory',
    })

    expect(logged()).not.toContain(WORRY)
    expect(logged()).not.toContain(ANSWER)
    expect(JSON.stringify(logActivityCallMock.mock.calls)).not.toContain(WORRY)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.chat.enrich_thought_bundle.success(attempt=1)',
        baseCostUsd: 0.002,
        context: undefined,
      }),
    )
  })

  it('a failing memory chat keeps the error but no prompt text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(false, 500, { error: 'down' })),
    )

    await expect(
      llmChatCompletion({
        task: 'memory.split_capture',
        userId: 'u1',
        messages: [{ role: 'user', content: WORRY }],
        contentOrigin: 'memory',
      }),
    ).rejects.toThrow(/LLM HTTP 500/)

    expect(logged()).not.toContain(WORRY)
    expect(JSON.stringify(logActivityCallMock.mock.calls)).not.toContain(WORRY)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: 'llm.chat.chat.error(attempt=3)', context: undefined }),
    )
  })

  it('other chats keep their preview in the activity log', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, {
          choices: [{ message: { role: 'assistant', content: ANSWER } }],
        }),
      ),
    )
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'u1', messages: [{ role: 'user', content: 'hello' }] })
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ context: 'hello' }),
    )
  })

  it('a memory embedding keeps its cost but logs no input text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(true, 200, { data: [{ embedding: [0.1] }], usage: { cost: 0.0001 } }),
      ),
    )

    await llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: [WORRY, 'second'], contentOrigin: 'memory' })

    expect(logged()).not.toContain(WORRY)
    expect(JSON.stringify(logActivityCallMock.mock.calls)).not.toContain(WORRY)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        operation: 'llm.embedding.success(attempt=1)',
        baseCostUsd: 0.0001,
        context: undefined,
      }),
    )
  })

  it('a failing memory embedding logs no input text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(false, 500, { error: 'down' })),
    )
    await expect(
      llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'u1', input: WORRY, contentOrigin: 'memory' }),
    ).rejects.toThrow()
    expect(logged()).not.toContain(WORRY)
    expect(JSON.stringify(logActivityCallMock.mock.calls)).not.toContain(WORRY)
  })

  it('a memory voice note keeps its cost but logs no transcript', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    const base = mockEnv.LLM_BASE_URL
    mockEnv.LLM_BASE_URL = 'https://byok.example/v3/compat'
    onTestFinished(() => {
      mockEnv.LLM_BASE_URL = base
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(true, 200, { text: WORRY, usage: { cost: 0.003 } })),
    )

    await llmCreateTranscription({
      task: 'speech.stt',
      userId: 'u1',
      audio: { bytes: new Uint8Array([1]), format: 'webm' },
      contentOrigin: 'memory',
    })

    expect(logged()).not.toContain(WORRY)
    expect(JSON.stringify(logActivityCallMock.mock.calls)).not.toContain(WORRY)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        baseCostUsd: 0.003,
        context: 'stt:mistral/voxtral-mini-transcribe-3-0',
      }),
    )
  })
})

describe('describeChatModel (what the gateway resolves for a chat call, no secrets)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_API_KEY = 'key-1'
    getDbMock.mockImplementation(() => {
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.from = () => chain
      chain.where = () => chain
      chain.limit = () => Promise.resolve([])
      return chain
    })
  })

  it('reports the provider, model, billing and gateway host the chat call would use', async () => {
    const { isByokBilling } = await import('$lib/server/llm/preferences')
    vi.mocked(isByokBilling).mockResolvedValue(true)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const described = await describeChatModel('u1')

    expect(described).toEqual({
      provider: 'endpoint',
      model: POOL_CHAT,
      billing: 'byok',
      gatewayHost: 'example.test',
    })
    expect(JSON.stringify(described)).not.toContain('key-1')
    expect(fetchMock).not.toHaveBeenCalled()
  })

})

/**
 * DC3 (plan/phase-demo-company.md D2): the company's per-person daily AI cap is enforced at the
 * gateway boundary — every model call (chat, embeddings, speech) checks the person it is made
 * for before resolving a provider or sending anything. Owner and admins are exempt; an unset
 * cap caps nobody.
 */
describe('llm client: per-person daily AI cap (members)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MODEL_EMBEDDING = 'qwen/qwen3-embedding-8b'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
    capStore.cap = 1
    capStore.roles = { mia: 'member', ada: 'owner', ali: 'admin' }
    capStore.spent = {}
  })

  afterEach(() => {
    capStore.cap = null
    capStore.roles = {}
    capStore.spent = {}
  })

  const ok = () => vi.fn(async () => response(true, 200, { choices: [], data: [{ embedding: [0.1] }] }))

  it('a member under the cap gets the model call', async () => {
    capStore.spent = { mia: 0.5 }
    const fetchMock = ok()
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'mia', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a member over the cap is refused before anything is sent, once (no retries), with the plain message', async () => {
    capStore.spent = { mia: 1.2 }
    const fetchMock = ok()
    vi.stubGlobal('fetch', fetchMock)
    const err = await llmChatCompletion({ task: 'memory.split_capture', userId: 'mia', messages: [{ role: 'user', content: 'hi' }] }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(LlmDailyCapError)
    expect((err as Error).message).toBe(
      "You've used today's AI allowance for this company. It resets at midnight UTC.",
    )
    await expect(llmCreateEmbeddings({ task: 'memory.capture_embedding', userId: 'mia', input: 'x' })).rejects.toBeInstanceOf(LlmDailyCapError)
    await expect(
      llmCreateTranscription({ task: 'speech.stt', userId: 'mia', audio: { bytes: new Uint8Array([1]), format: 'wav' } }),
    ).rejects.toBeInstanceOf(LlmDailyCapError)
    await expect(llmCreateSpeech({ task: 'speech.tts', userId: 'mia', voice: 'alloy', text: 'hi' })).rejects.toBeInstanceOf(
      LlmDailyCapError,
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(logActivityCallMock).not.toHaveBeenCalled()
  })

  it('the owner and admins are never capped', async () => {
    capStore.spent = { ada: 40, ali: 40 }
    const fetchMock = ok()
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'ada', messages: [{ role: 'user', content: 'hi' }] })
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'ali', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('an unset cap caps nobody', async () => {
    capStore.cap = null
    capStore.spent = { mia: 40 }
    const fetchMock = ok()
    vi.stubGlobal('fetch', fetchMock)
    await llmChatCompletion({ task: 'memory.split_capture', userId: 'mia', messages: [{ role: 'user', content: 'hi' }] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('counts against the person the call is logged to (the tenant user), as the cost log does', async () => {
    capStore.spent = { mia: 2 }
    const fetchMock = ok()
    vi.stubGlobal('fetch', fetchMock)
    // Fresh instances of both (earlier specs reset the module graph): one AsyncLocalStorage.
    vi.resetModules()
    const { tenantUserAsyncLocal } = await import('$lib/server/db/tenant-context')
    const fresh = await import('./llm-client')
    const err = await tenantUserAsyncLocal
      .run('mia', () => fresh.llmChatCompletion({ task: 'memory.split_capture', userId: 'ada', messages: [{ role: 'user', content: 'hi' }] }))
      .catch((e: unknown) => e)
    expect((err as Error).name).toBe('LlmDailyCapError')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})


/** A streamed chat-completions response: one SSE `data:` line per chunk, split across reads. */
function sseResponse(chunks: unknown[], opts: { status?: number; split?: number } = {}): Response {
  const text = chunks.map((c) => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  const step = opts.split ?? 7
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += step) controller.enqueue(bytes.subarray(i, i + step))
      controller.close()
    },
  })
  return new Response(body, { status: opts.status ?? 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('sseDataPayloads', () => {
  it('yields each data payload, across chunk boundaries, skipping comments', async () => {
    const out: string[] = []
    const res = sseResponse([{ a: 1 }, '[DONE]'], { split: 3 })
    for await (const p of sseDataPayloads(res.body!)) out.push(p)
    expect(out).toEqual(['{"a":1}', '[DONE]'])
  })
})

describe('llmChatCompletionStream (the gateway, streamed)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnv.LLM_BASE_URL = 'https://example.test'
    mockEnv.LLM_MODEL_CHAT = 'gpt-test'
    mockEnv.LLM_MIN_REQUEST_INTERVAL_MS = '0'
    mockEnv.LLM_REQUEST_TIMEOUT_MS = ''
    mockEnv.LLM_API_KEY = 'key-1'
  })

  it('hands each piece of text over as it arrives and logs one call with the reported cost', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse([
        { choices: [{ delta: { content: 'Hel' } }] },
        { choices: [{ delta: { content: 'lo' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.0012 } },
        '[DONE]',
      ]),
    )
    vi.stubGlobal('fetch', fetchMock)
    const deltas: Array<[string, number]> = []
    const body = await llmChatCompletionStream({
      task: 'email.owl_compose',
      userId: 'u1',
      messages: [{ role: 'user', content: 'write' }],
      onDelta: (d, n) => deltas.push([d, n]),
    })
    expect(deltas).toEqual([
      ['Hel', 3],
      ['lo', 5],
    ])
    expect(chatCompletionText(body)).toBe('Hello')
    const sent = JSON.parse(fetchMockInit(fetchMock, 0).body as string) as Record<string, unknown>
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    expect(logActivityCallMock).toHaveBeenCalledTimes(1)
    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({ operation: expect.stringMatching(/\.stream\.success\(attempt=1\)$/), outcome: 'ok', baseCostUsd: 0.0012 }),
    )
  })

  it('retries a stream that failed before any text, and never after text was shown', async () => {
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1
        if (calls === 1) return response(false, 503, { error: 'busy' })
        return sseResponse([{ choices: [{ delta: { content: 'ok' } }] }, { error: { message: 'provider died' } }])
      }),
    )
    await expect(
      llmChatCompletionStream({ task: 'email.owl_compose', userId: 'u1', messages: [{ role: 'user', content: 'x' }], onDelta: () => {} }),
    ).rejects.toThrow(/provider died/)
    expect(calls).toBe(2)
  })

  it('stops with an AbortError when the caller aborts', async () => {
    vi.stubGlobal('fetch', fetchThatWaitsForAbort())
    const ac = new AbortController()
    const run = llmChatCompletionStream({ task: 'email.owl_compose', userId: 'u1', messages: [{ role: 'user', content: 'x' }], onDelta: () => {}, signal: ac.signal })
    ac.abort()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
  })
})
