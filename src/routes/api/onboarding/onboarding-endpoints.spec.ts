import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  saveProviderConfigMock,
  isByokUiEnabledMock,
  endpointModelIdsMock,
  authDbMock,
} = vi.hoisted(() => ({
  saveProviderConfigMock: vi.fn(),
  isByokUiEnabledMock: vi.fn(),
  endpointModelIdsMock: vi.fn(),
  authDbMock: {},
}))

vi.mock('$lib/server/llm/save-provider-config', () => ({
  saveProviderConfig: saveProviderConfigMock,
}))
vi.mock('$lib/server/llm/endpoint-models', () => ({ endpointModelIds: endpointModelIdsMock }))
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

    describe('the setup’s own key: an address and a key, no models named', () => {
      const own = (baseUrl: string) => event({ provider: 'endpoint', baseUrl, modelChat: undefined, modelEmbedding: undefined })

      it('saves once the endpoint lists a pool chat and embedding model', async () => {
        endpointModelIdsMock.mockResolvedValue(new Set(['mistral/deepseek-v4-1-flash-1017', 'ovhcloud/Qwen3-Embedding-8B']))
        expect((await POST_PROVIDER(own('https://api.opper.ai/v3/compat'))).status).toBe(200)
        expect(saveProviderConfigMock).toHaveBeenCalledWith(expect.objectContaining({ provider: 'endpoint', modelChat: undefined, modelEmbedding: undefined }))
      })

      it('refuses an endpoint without them, saving nothing', async () => {
        endpointModelIdsMock.mockResolvedValue(new Set(['vendor/other']))
        const res = await POST_PROVIDER(own('https://gw.example.test/v1'))
        expect(res.status).toBe(400)
        await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/lists none of the models we run on for chat/) })
        expect(saveProviderConfigMock).not.toHaveBeenCalled()
      })

      it('takes a US provider like any other (owner, 2026-12-22: the company chooses)', async () => {
        endpointModelIdsMock.mockResolvedValue(new Set(['openai/gpt-5-mini', 'qwen/qwen3-embedding-8b']))
        expect((await POST_PROVIDER(own('https://openrouter.ai/api/v1'))).status).toBe(200)
        expect(saveProviderConfigMock).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://openrouter.ai/api/v1' }))
      })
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
