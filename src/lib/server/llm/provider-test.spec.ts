import type { ResolvedLlmConfig } from './types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { logActivityCallMock, getDbMock } = vi.hoisted(() => ({
  logActivityCallMock: vi.fn(),
  getDbMock: vi.fn(),
}))

vi.mock('$lib/server/db', () => ({ getDb: getDbMock }))
vi.mock('$lib/server/activity/log-call', () => ({ logActivityCall: logActivityCallMock }))

import { testLlmProviderConnection } from './provider-test'

function response(ok: boolean, status: number, body: unknown): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

const groqConfig: ResolvedLlmConfig = {
  provider: 'groq',
  baseUrl: 'https://groq.example/api/v1',
  apiKey: 'key-1',
  modelChat: 'openai/gpt-4o-mini',
  modelEmbedding: null,
}

describe('testLlmProviderConnection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getDbMock.mockReturnValue({})
  })

  it('pings with a 1-token completion and reports ok with model + latency', async () => {
    const fetchMock = vi.fn(async () =>
      response(true, 200, {
        model: 'openai/gpt-4o-mini',
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await testLlmProviderConnection('u1', groqConfig)

    expect(result).toMatchObject({ ok: true, model: 'openai/gpt-4o-mini' })
    expect((result as { latencyMs: number }).latencyMs).toBeGreaterThanOrEqual(0)

    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string) as {
      model: string
      max_tokens: number
      messages: Array<{ role: string; content: string }>
    }
    expect(body.model).toBe('openai/gpt-4o-mini')
    expect(body.max_tokens).toBe(1)
    expect(body.messages).toEqual([{ role: 'user', content: 'ping' }])
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://groq.example/api/v1/chat/completions',
    )
  })

  it('fails loud with the gateway error on HTTP failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(false, 401, { error: 'bad key' })))

    const result = await testLlmProviderConnection('u1', groqConfig)

    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toContain('401')
    expect((result as { error: string }).error).toContain('bad key')
  })

  it('fails without any request when the chat model is missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await testLlmProviderConnection('u1', {
      ...groqConfig,
      modelChat: null,
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toMatch(/model/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses OpenRouter (data in the US) before any request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await testLlmProviderConnection('u1', { ...groqConfig, baseUrl: 'https://openrouter.ai/api/v1' })

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('OpenRouter cannot be used') })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('logs the provider-test call for cost tracking', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(true, 200, { choices: [] })))

    await testLlmProviderConnection('u1', groqConfig)

    expect(logActivityCallMock).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      expect.objectContaining({
        provider: 'endpoint',
        operation: expect.stringContaining('llm.chat.provider-test'),
      }),
    )
  })
})
