import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LlmNotConfiguredError } from './errors'

const { mockEnv, rows, decryptMock } = vi.hoisted(() => ({
  mockEnv: {} as Record<string, string | undefined>,
  rows: { provider: [] as unknown[] },
  decryptMock: vi.fn(async () => 'sk-decrypted'),
}))
vi.mock('$lib/server/env/private-env', () => ({ env: mockEnv }))
vi.mock('$lib/server/crypto/tenant-encryption', () => ({ decryptTenantValue: decryptMock }))
vi.mock('$lib/server/db', () => {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.from = () => chain
  chain.where = () => chain
  chain.limit = async () => rows.provider
  return { withDbUser: async (_userId: string, fn: (db: unknown) => Promise<unknown>) => fn(chain) }
})

import { COPILOT_SIGN_IN_REMOVED, loadLlmProviderConfig } from './byok-credentials'
import { US_PROVIDER_REFUSED } from './llm-config-guard'

const row = (over: Record<string, unknown> = {}) => ({
  provider: 'endpoint',
  baseUrl: 'https://gateway.example/v1/',
  apiKey: '',
  apiKeyEncrypted: 'sealed',
  authType: 'api_key',
  modelChat: null,
  modelEmbedding: null,
  ...over,
})

describe('loadLlmProviderConfig', () => {
  beforeEach(() => {
    for (const key of Object.keys(mockEnv)) delete mockEnv[key]
    rows.provider = []
    decryptMock.mockClear()
  })

  it('loads the saved endpoint with its decrypted key', async () => {
    rows.provider = [row()]
    await expect(loadLlmProviderConfig('u1', 'endpoint')).resolves.toMatchObject({ provider: 'endpoint', baseUrl: 'https://gateway.example/v1', apiKey: 'sk-decrypted' })
  })

  it('a row left from the removed Copilot sign-in fails loud, its token never read', async () => {
    rows.provider = [row({ provider: 'github_copilot', authType: 'oauth', oauthAccessEncrypted: 'sealed-token' })]
    const err = await loadLlmProviderConfig('u1', 'github_copilot').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect((err as Error).message).toBe(COPILOT_SIGN_IN_REMOVED)
    expect(decryptMock).not.toHaveBeenCalled()
  })

  it('a saved OpenRouter endpoint is refused on use, never swapped for the environment endpoint', async () => {
    mockEnv.LLM_BASE_URL = 'https://gateway.example/v1'
    mockEnv.LLM_API_KEY = 'env-key'
    rows.provider = [row({ baseUrl: 'https://openrouter.ai/api/v1' })]
    await expect(loadLlmProviderConfig('u1', 'endpoint')).rejects.toThrow(US_PROVIDER_REFUSED)
  })

  it('an environment endpoint on OpenRouter is refused too', async () => {
    mockEnv.LLM_BASE_URL = 'https://openrouter.ai/api/v1'
    mockEnv.LLM_API_KEY = 'env-key'
    await expect(loadLlmProviderConfig('u1', 'endpoint')).rejects.toThrow(US_PROVIDER_REFUSED)
  })
})
