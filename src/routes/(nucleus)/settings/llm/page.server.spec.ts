import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getDbMock, isUserAdminMock, decryptTenantValueMock, setSwitchMock, setSlotMock, saveProviderMock } = vi.hoisted(() => ({
  saveProviderMock: vi.fn(),
  getDbMock: vi.fn(),
  isUserAdminMock: vi.fn(),
  decryptTenantValueMock: vi.fn(),
  setSwitchMock: vi.fn(),
  setSlotMock: vi.fn(),
}))

vi.mock('$lib/server/llm/company-provider', () => ({ companyOwnerId: async () => 'owner-1' }))
const viewProvider = vi.hoisted(() => ({
  current: 'endpoint' as 'endpoint' | 'opper',
  eigen: false,
  ttsListed: true,
  endpointError: null as string | null,
}))
vi.mock('$lib/server/llm/company-ai-settings', async (actual) => ({
  ...(await actual<typeof import('$lib/server/llm/company-ai-settings')>()),
  readCompanyAiView: async () => ({
    useEigenInference: viewProvider.eigen,
    provider: viewProvider.current,
    providerLabel: viewProvider.current === 'opper' ? 'Opper' : 'api.opper.ai',
    eigenInferenceAvailable: false,
    embeddingModel: null,
    endpointError: viewProvider.endpointError,
    slots: [
      { slot: 'chat', model: '~deepseek/deepseek-flash-latest', pick: null, options: [], available: true },
      { slot: 'stt', model: 'mistral/voxtral-mini-transcribe-3-0', pick: null, options: [], available: true },
      { slot: 'tts', model: 'mistral/voxtral-mini-tts-3-0', pick: null, options: [], available: viewProvider.ttsListed },
      { slot: 'decision', model: 'ovhcloud/clef-flash', pick: null, options: [], available: true },
    ],
  }),
  setCompanyUseEigenInference: setSwitchMock,
  setCompanySlotModel: setSlotMock,
}))

vi.mock('$lib/server/db', () => ({ getDb: getDbMock }))
vi.mock('$lib/server/settings/ai-monthly-limit-page', () => ({ loadAiCredit: async () => null, loadAiMonthlyLimit: async () => null, setAiMonthlyLimitAction: vi.fn() }))
vi.mock('$lib/server/settings/ai-reply-budget-page', () => ({ loadAiReplyBudget: async () => null, setAiReplyBudgetAction: vi.fn() }))
vi.mock('$lib/server/settings/member-ai-cap-page', () => ({
  loadMemberAiCap: async () => ({
    usage: { role: 'member', capUsd: null, capApplies: false, spentUsd: 0, remainingUsd: null, resetsAt: '2026-11-24T00:00:00.000Z' },
  }),
  setMemberAiCapAction: vi.fn(),
}))
vi.mock('$lib/server/auth/user-role', () => ({ isUserAdmin: isUserAdminMock }))
vi.mock('$lib/server/llm/preferences', () => ({
  hasSavedByokLlmCredentials: vi.fn(),
}))
vi.mock('$lib/server/llm/save-provider-config', () => ({ saveProviderConfig: saveProviderMock }))
vi.mock('$lib/server/settings/byok-ui', () => ({ isByokUiEnabled: () => true }))
vi.mock('$lib/server/crypto/tenant-encryption', () => ({
  decryptTenantValue: decryptTenantValueMock,
  encryptTenantValue: vi.fn(),
}))
vi.mock('$lib/server/env/private-env', () => ({
  env: {
    LLM_MODEL_CHAT: '',
    LLM_MODEL_EMBEDDING: '',
  },
}))

vi.mock('$lib/server/llm/speech-readiness', () => ({
  speechToTextReadiness: vi.fn(async () => ({ ready: false, missing: 'endpoint_key' })),
}))

import { actions, load } from './+page.server'

function makeSelectChain(rows: unknown[]) {
  const chain: {
    from: ReturnType<typeof vi.fn>
    where: ReturnType<typeof vi.fn>
    limit: ReturnType<typeof vi.fn>
    then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => Promise<unknown>
  } = {
    from: vi.fn(),
    where: vi.fn(),
    limit: vi.fn(async () => rows),
    then: (onFulfilled, onRejected) => Promise.resolve(rows).then(onFulfilled, onRejected),
  }
  chain.from.mockReturnValue(chain)
  chain.where.mockReturnValue(chain)
  return chain
}

describe('settings/llm page server load', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isUserAdminMock.mockResolvedValue(false)
    viewProvider.ttsListed = true
    viewProvider.endpointError = null
    getDbMock.mockReturnValue({
      select: vi.fn(() => makeSelectChain([])),
    })
  })

  it('redirects unauthenticated users to login', async () => {
    await expect(
      load({
        locals: { user: null },
        url: new URL('http://localhost/settings/llm'),
      } as never),
    ).rejects.toMatchObject({ status: 302, location: '/login' })
  })

  it('returns empty LLM settings shape without throwing when authenticated', async () => {
    const result = await load({
      locals: { user: { id: 'u1', email: 'a@b.c' } },
      url: new URL('http://localhost/settings/llm'),
    } as never)

    expect(result.isAdmin).toBe(false)
    expect(result.byokConfigured).toBe(false)
    expect(result.activeProvider).toBe('endpoint')
    expect(result.endpoint).toEqual({ configured: false, active: true, baseUrl: '', apiKey: '' })
    expect(result).not.toHaveProperty('providers')
  })

  it('carries the saved endpoint: its URL, its decrypted key, and whether it is active', async () => {
    decryptTenantValueMock.mockResolvedValue('sk-live')
    getDbMock.mockReturnValue({
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ provider: 'groq' }]))
        .mockReturnValueOnce(
          makeSelectChain([{ provider: 'endpoint', baseUrl: 'https://gw.example/v1', apiKey: '', apiKeyEncrypted: 'enc' }]),
        ),
    })
    const result = await load({
      locals: { user: { id: 'owner-1', email: 'o@b.c' } },
      url: new URL('http://localhost/settings/llm'),
    } as never)
    expect(result.endpoint).toEqual({ configured: true, active: false, baseUrl: 'https://gw.example/v1', apiKey: 'sk-live' })
    expect(result.byokConfigured).toBe(true)
  })

  it('carries the speech status: dictation readiness and whether the endpoint lists each speech model', async () => {
    viewProvider.ttsListed = false
    const result = await load({
      locals: { user: { id: 'u1', email: 'a@b.c' } },
      url: new URL('http://localhost/settings/llm'),
    } as never)
    expect(result.speech).toEqual({
      dictation: { ready: false, missing: 'endpoint_key' },
      models: [
        { feature: 'dictation', model: 'mistral/voxtral-mini-transcribe-3-0', endpoints: 1, providers: ['api.opper.ai'] },
        { feature: 'voice', model: 'mistral/voxtral-mini-tts-3-0', endpoints: 0, providers: [] },
      ],
      // Own key: speech runs through the company's endpoint (the component says so), no provider named.
      providerLabel: null,
    })
  })

  it('an endpoint whose model list cannot be read shows the error on each speech model, never as fine', async () => {
    viewProvider.endpointError = 'The company endpoint answered 503 to https://gw.example/v1/models, so its models are unknown.'
    const result = await load({
      locals: { user: { id: 'u1', email: 'a@b.c' } },
      url: new URL('http://localhost/settings/llm'),
    } as never)
    expect(result.speech.models).toEqual([
      { feature: 'dictation', model: 'mistral/voxtral-mini-transcribe-3-0', error: viewProvider.endpointError },
      { feature: 'voice', model: 'mistral/voxtral-mini-tts-3-0', error: viewProvider.endpointError },
    ])
  })

  it('on eigenInference nothing names the provider or a model (wish 60bd7be2)', async () => {
    viewProvider.current = 'opper'
    viewProvider.eigen = true
    try {
      const result = await load({
        locals: { user: { id: 'u1', email: 'a@b.c' } },
        url: new URL('http://localhost/settings/llm'),
      } as never)
      expect(result.speech).toMatchObject({ models: [], providerLabel: 'eigenInference' })
      expect(result.ai).toMatchObject({ providerLabel: 'eigenInference', slots: [], embeddingModel: null })
      expect(JSON.stringify({ ai: result.ai, speech: result.speech })).not.toMatch(/Opper|OpenRouter|deepseek|qwen|voxtral|clef/)
    } finally {
      viewProvider.current = 'endpoint'
      viewProvider.eigen = false
    }
  })

  it('carries the company AI settings and the status of the speech models the company runs on', async () => {
    const result = await load({
      locals: { user: { id: 'owner-1', email: 'o@b.c' } },
      url: new URL('http://localhost/settings/llm'),
    } as never)
    expect(result.isOwner).toBe(true)
    expect(result.canManageAi).toBe(false)
    expect(result.ai.slots.map((s: { slot: string }) => s.slot)).toEqual(['chat', 'stt', 'tts', 'decision'])
    expect(result.ai).toMatchObject({ provider: 'endpoint', providerLabel: 'api.opper.ai' })
    expect(result.speech.models.map((s: { feature: string; model: string }) => [s.feature, s.model])).toEqual([
      ['dictation', 'mistral/voxtral-mini-transcribe-3-0'],
      ['voice', 'mistral/voxtral-mini-tts-3-0'],
    ])
  })
})

function post(fields: Record<string, string>, userId = 'u1') {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.set(k, v)
  return {
    locals: { user: { id: userId, email: 'a@b.c' } },
    request: new Request('http://localhost/settings/llm', { method: 'POST', body }),
  } as never
}

describe('settings/llm actions: the switch and the slots (owners and admins only)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('a member cannot switch eigenInference or pick a model', async () => {
    isUserAdminMock.mockResolvedValue(false)
    await expect(actions.setEigenInference!(post({ on: 'true' }))).resolves.toMatchObject({ status: 403 })
    await expect(actions.setSlot!(post({ slot: 'chat', model: 'qwen/qwen3.8-flash' }))).resolves.toMatchObject({ status: 403 })
    expect(setSwitchMock).not.toHaveBeenCalled()
    expect(setSlotMock).not.toHaveBeenCalled()
  })

  it('an admin switches eigenInference off and picks a pool model', async () => {
    isUserAdminMock.mockResolvedValue(true)
    await actions.setEigenInference!(post({ on: 'false' }))
    expect(setSwitchMock).toHaveBeenCalledWith(false, 'u1')
    await actions.setSlot!(post({ slot: 'chat', model: 'qwen/qwen3.8-flash' }))
    expect(setSlotMock).toHaveBeenCalledWith('chat', 'qwen/qwen3.8-flash', 'u1')
  })

  it('a model outside the pool is a 400 with the reason, nothing saved', async () => {
    isUserAdminMock.mockResolvedValue(true)
    const { CompanyAiInputError } = await import('$lib/server/llm/company-ai-settings')
    setSlotMock.mockRejectedValueOnce(new CompanyAiInputError('"vendor/x" is not in the model pool'))
    await expect(actions.setSlot!(post({ slot: 'chat', model: 'vendor/x' }))).resolves.toMatchObject({
      status: 400,
      data: { slotMessage: '"vendor/x" is not in the model pool' },
    })
  })
})

describe('settings/llm saveLlmConfig: one endpoint and key', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('saves whatever URL and key it is given as the endpoint, made active', async () => {
    await expect(
      actions.saveLlmConfig!(post({ baseUrl: 'https://api.eurouter.ai/v1', apiKey: 'sk-x', provider: 'eurouter', ruleChat: 'r' })),
    ).resolves.toEqual({ llmMessage: 'Endpoint saved.' })
    expect(saveProviderMock).toHaveBeenCalledWith({
      userId: 'u1',
      provider: 'endpoint',
      baseUrl: 'https://api.eurouter.ai/v1',
      apiKey: 'sk-x',
    })
  })

  it('a refused endpoint is a 400 with the reason', async () => {
    saveProviderMock.mockRejectedValueOnce(new Error('Base URL must start with http:// or https://'))
    await expect(actions.saveLlmConfig!(post({ baseUrl: 'gw.example', apiKey: 'k' }))).resolves.toMatchObject({
      status: 400,
      data: { llmMessage: 'Base URL must start with http:// or https://' },
    })
  })

  it('the routing-rule and provider-switch actions are gone', () => {
    expect(actions).not.toHaveProperty('saveModelConfig')
    expect(actions).not.toHaveProperty('setActiveProvider')
  })
})
