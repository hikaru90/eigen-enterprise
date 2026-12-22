import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  saveProviderConfigMock,
  isByokUiEnabledMock,
  authDbMock,
} = vi.hoisted(() => ({
  saveProviderConfigMock: vi.fn(),
  isByokUiEnabledMock: vi.fn(),
  authDbMock: {},
}))

vi.mock('$lib/server/llm/save-provider-config', () => ({
  saveProviderConfig: saveProviderConfigMock,
}))
vi.mock('$lib/server/settings/byok-ui', () => ({ isByokUiEnabled: isByokUiEnabledMock }))
vi.mock('$lib/server/db/auth-db', () => ({ authDb: authDbMock }))

import { POST as POST_PROVIDER } from './provider/+server'

function event(overrides?: Record<string, unknown>) {
  return {
    locals: { user: { id: 'u1', email: 'a@b.c' } },
    request: {
      json: async () => ({
        provider: 'groq',
        baseUrl: 'https://groq.example/openai/v1',
        apiKey: 'key-1',
        modelChat: 'openai/gpt-4o-mini',
        modelEmbedding: 'qwen/qwen3-embedding-8b',
        ...(overrides ?? {}),
      }),
    },
  } as never
}

function updateChain() {
  const chain: Record<string, unknown> = {}
  chain.update = () => chain
  chain.set = () => chain
  chain.where = () => Promise.resolve()
  return chain
}

describe('onboarding provider endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isByokUiEnabledMock.mockReturnValue(true)
    saveProviderConfigMock.mockResolvedValue(undefined)
    authDbMock.update = vi.fn(() => updateChain())
  })

  describe('POST /api/onboarding/provider', () => {
    it('saves via the shared service and marks onboarding complete', async () => {
      const res = await POST_PROVIDER(event())

      expect(res.status).toBe(200)
      expect(saveProviderConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u1',
          provider: 'groq',
          baseUrl: 'https://groq.example/openai/v1',
          setActive: true,
        }),
      )
      expect(authDbMock.update).toHaveBeenCalled()
      await expect(res.json()).resolves.toMatchObject({ ok: true })
    })

    it('rejects anonymous callers', async () => {
      const res = await POST_PROVIDER({ locals: { user: null }, request: event().request } as never)
      expect(res.status).toBe(401)
    })

    it('rejects deployments with the BYOK UI disabled', async () => {
      isByokUiEnabledMock.mockReturnValue(false)
      const res = await POST_PROVIDER(event())
      expect(res.status).toBe(403)
    })

    it('maps validation failures to 400 with the service message', async () => {
      saveProviderConfigMock.mockRejectedValue(new Error('Base URL must start with http:// or https://'))
      const res = await POST_PROVIDER(event({ baseUrl: 'groq.example' }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: 'Base URL must start with http:// or https://',
      })
    })

    it('an embedding model is required: memory depends on it', async () => {
      const res = await POST_PROVIDER(event({ modelEmbedding: '' }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/embedding model is required/) })
      expect(saveProviderConfigMock).not.toHaveBeenCalled()
    })

    it('EUrouter is a provider like any other: a chat model, no routing rules', async () => {
      const res = await POST_PROVIDER(
        event({
          provider: 'eurouter',
          baseUrl: 'https://gw.example.test/v1',
          ruleChat: 'rule-1',
          ruleEmbedding: 'rule-2',
          modelChat: '',
        }),
      )
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({ error: 'A chat model is required.' })
      expect(saveProviderConfigMock).not.toHaveBeenCalled()
    })
  })
})
