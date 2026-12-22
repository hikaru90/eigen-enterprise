import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  ownerId: vi.fn(async (): Promise<string | null> => 'owner-1'),
  selectQueue: [] as unknown[][],
  updateReturning: vi.fn(async (): Promise<unknown[]> => []),
  updateSet: vi.fn(),
  setActive: vi.fn(async (): Promise<void> => undefined),
  saveName: vi.fn(async (): Promise<{ ok: true; name: string } | { ok: false; error: string }> => ({
    ok: true,
    name: 'x',
  })),
  byokUi: vi.fn(() => true),
  withDbUserIds: [] as string[],
  eigenInference: false,
}))

vi.mock('$lib/server/db', () => {
  const db = {
    select: () => {
      const rows = m.selectQueue.shift() ?? []
      const node = {
        from: () => node,
        where: () => node,
        limit: () => Promise.resolve(rows),
        then: (resolve: (r: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
      }
      return node
    },
    update: () => ({
      set: (set: unknown) => {
        m.updateSet(set)
        return { where: () => ({ returning: m.updateReturning }) }
      },
    }),
  }
  return {
    withDbUser: async (id: string, fn: (d: unknown) => Promise<unknown>) => {
      m.withDbUserIds.push(id)
      return fn(db)
    },
  }
})
vi.mock('$lib/server/llm/company-provider', () => ({
  companyOwnerId: m.ownerId,
  onCompanyProvider: async (fn: () => Promise<unknown>) => fn(),
}))
vi.mock('$lib/server/llm/llm-client', () => ({ describeChatModel: vi.fn() }))
vi.mock('$lib/server/llm/company-ai-settings', async (actual) => ({
  ...(await actual<typeof import('$lib/server/llm/company-ai-settings')>()),
  readCompanyAiView: async () => ({
    useEigenInference: m.eigenInference,
    provider: m.eigenInference ? 'opper' : 'endpoint',
    providerLabel: m.eigenInference ? 'Opper' : 'api.opper.ai',
    eigenInferenceAvailable: false,
    slots: [
      { slot: 'chat', model: '~deepseek/deepseek-flash-latest', pick: null, available: true, options: [{ id: '~deepseek/deepseek-flash-latest', note: 'n', recommended: true }, { id: 'qwen/qwen3.8-flash', note: 'n', recommended: false }] },
      { slot: 'stt', model: 'mistral/voxtral-mini-transcribe-3-0', pick: null, available: true, options: [{ id: 'mistral/voxtral-mini-transcribe-3-0', note: 'n', recommended: true }] },
      { slot: 'tts', model: 'mistral/voxtral-mini-tts-3-0', pick: null, available: true, options: [{ id: 'mistral/voxtral-mini-tts-3-0', note: 'n', recommended: true }] },
      { slot: 'decision', model: 'ovhcloud/clef-flash', pick: null, available: true, options: [{ id: 'ovhcloud/clef-flash', note: 'n', recommended: true }] },
    ],
    embeddingModel: 'qwen/qwen3-embedding-8b',
    endpointError: null,
  }),
}))
vi.mock('$lib/server/llm/active-provider', () => ({ setActiveLlmProvider: m.setActive }))
vi.mock('$lib/server/overview/sources', () => ({
  companyIdentity: async () => ({ name: 'Kindred', logo: null }),
}))
vi.mock('$lib/server/company/service', () => ({ saveCompanyName: m.saveName }))
vi.mock('$lib/server/company/store', () => ({ companyProfileStore: () => ({}) }))
vi.mock('$lib/server/profile/service', () => ({ getProfile: vi.fn() }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: vi.fn() }))
vi.mock('$lib/server/settings/byok-ui', () => ({ isByokUiEnabled: m.byokUi }))

import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import { agentSettingsPort } from './agent-settings'

beforeEach(() => {
  m.selectQueue.length = 0
  m.withDbUserIds.length = 0
  m.updateReturning.mockReset().mockResolvedValue([])
  m.updateSet.mockReset()
  m.setActive.mockClear()
  m.saveName.mockReset().mockResolvedValue({ ok: true, name: 'x' })
  m.ownerId.mockReset().mockResolvedValue('owner-1')
  m.byokUi.mockReset().mockReturnValue(true)
  m.eigenInference = false
})

describe('on eigenInference no model or provider is named (wish 60bd7be2)', () => {
  it('settings.get: no provider, no slots, no embedding model', async () => {
    m.eigenInference = true
    m.selectQueue.push([{ provider: 'endpoint' }], [])
    const view = await agentSettingsPort.read()
    expect(view.ai).toMatchObject({ eigenInference: true, modelProvider: 'opper', providerLabel: 'eigenInference', slots: [], embeddingModel: null, billing: 'platform' })
    expect(JSON.stringify(view)).not.toMatch(/deepseek|qwen|voxtral|clef|Opper/)
  })

  it('whoami: the model is eigenInference', async () => {
    const { describeChatModel } = await import('$lib/server/llm/llm-client')
    vi.mocked(describeChatModel).mockResolvedValue({ provider: 'platform', model: 'mistral/deepseek-v4-1-flash-1017', routingRuleId: null, billing: 'platform', gatewayHost: 'api.opper.ai' })
    await expect(agentSettingsPort.modelFor('u1')).resolves.toEqual({ provider: 'eigenInference', model: 'eigenInference', routingRuleId: null, billing: 'platform', gatewayHost: 'eigenInference' })
  })
})

describe('agentSettingsPort.read', () => {
  it('reads the owner’s AI settings and never carries a credential', async () => {
    m.selectQueue.push(
      [{ provider: 'endpoint' }],
      [
        {
          provider: 'endpoint',
          baseUrl: 'https://api.opper.ai/v3/compat',
          apiKey: 'sk-SECRET',
          apiKeyEncrypted: 'enc-SECRET',
          authType: 'api_key',
          oauthAccessEncrypted: null,
          oauthRefreshEncrypted: null,
          modelChat: 'anthropic/claude-x',
          modelEmbedding: '',
          ruleChat: 'stale-rule',
          ruleEmbedding: null,
        },
      ],
    )
    const view = await agentSettingsPort.read()
    expect(m.withDbUserIds).toEqual(['owner-1'])
    expect(view).toEqual({
      company: { name: 'Kindred', hasLogo: false },
      ai: {
        eigenInference: false,
        modelProvider: 'endpoint',
        providerLabel: 'api.opper.ai',
        slots: [
          { slot: 'chat', model: '~deepseek/deepseek-flash-latest', pick: null, available: true, options: ['~deepseek/deepseek-flash-latest', 'qwen/qwen3.8-flash'] },
          { slot: 'stt', model: 'mistral/voxtral-mini-transcribe-3-0', pick: null, available: true, options: ['mistral/voxtral-mini-transcribe-3-0'] },
          { slot: 'tts', model: 'mistral/voxtral-mini-tts-3-0', pick: null, available: true, options: ['mistral/voxtral-mini-tts-3-0'] },
          { slot: 'decision', model: 'ovhcloud/clef-flash', pick: null, available: true, options: ['ovhcloud/clef-flash'] },
        ],
        embeddingModel: 'qwen/qwen3-embedding-8b',
        activeProvider: 'endpoint',
        billing: 'byok',
        providers: [
          {
            provider: 'endpoint',
            configured: true,
            authType: 'api_key',
            modelChat: 'anthropic/claude-x',
            modelEmbedding: null,
            // deprecated, always null: a stale stored rule never reaches the agent
            ruleChat: null,
            ruleEmbedding: null,
          },
        ],
      },
    })
    expect(JSON.stringify(view)).not.toContain('SECRET')
  })

  it('a row the gateway refuses is not configured (the removed Copilot sign-in); an own key at any provider is', async () => {
    const row = { apiKey: 'k', apiKeyEncrypted: null, oauthAccessEncrypted: null, oauthRefreshEncrypted: null, modelChat: null, modelEmbedding: null }
    m.selectQueue.push(
      [{ provider: 'github_copilot' }],
      [
        { ...row, provider: 'github_copilot', baseUrl: 'https://copilot.example', authType: 'oauth', oauthAccessEncrypted: 'enc' },
        { ...row, provider: 'endpoint', baseUrl: 'https://openrouter.ai/api/v1', authType: 'api_key' },
      ],
    )
    const view = await agentSettingsPort.read()
    expect(view.ai.providers.map((p) => [p.provider, p.configured])).toEqual([['github_copilot', false], ['endpoint', true]])
  })

  it('no owner yet: fails loud, reads nothing', async () => {
    m.ownerId.mockResolvedValue(null)
    await expect(agentSettingsPort.read()).rejects.toMatchObject({ code: 'not_configured' })
  })
})

describe('agentSettingsPort.apply', () => {
  it('company_name saves as the acting person; a refused name is invalid input', async () => {
    await agentSettingsPort.apply({ setting: 'company_name', value: 'Kindred Labs' }, 'u-actor')
    expect(m.saveName).toHaveBeenCalledWith('Kindred Labs', 'u-actor', { store: {} })
    expect(m.withDbUserIds).toEqual(['u-actor'])

    m.saveName.mockResolvedValue({ ok: false, error: 'Give the company a name.' })
    await expect(
      agentSettingsPort.apply({ setting: 'company_name', value: ' ' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'invalid_input', message: 'Give the company a name.' })
  })

  it('ai_active_provider switches on the owner’s account, and only where the deployment allows it', async () => {
    await agentSettingsPort.apply({ setting: 'ai_active_provider', value: 'endpoint' }, 'u-actor')
    expect(m.setActive).toHaveBeenCalledWith(expect.anything(), 'owner-1', 'endpoint')

    m.byokUi.mockReturnValue(false)
    await expect(
      agentSettingsPort.apply({ setting: 'ai_active_provider', value: 'endpoint' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'not_configured' })
  })

  it('ai_active_provider refuses the deprecated eurouter / openrouter values: one endpoint replaced them', async () => {
    for (const value of ['eurouter', 'openrouter'] as const) {
      await expect(agentSettingsPort.apply({ setting: 'ai_active_provider', value }, 'u-actor')).rejects.toMatchObject({
        code: 'invalid_input',
        message: expect.stringMatching(/value: "endpoint"/),
        details: { provider: value },
      })
    }
    expect(m.setActive).not.toHaveBeenCalled()
  })

  it('the deprecated routing-rule settings fail loud and write nothing', async () => {
    for (const setting of ['ai_chat_routing_rule', 'ai_embedding_routing_rule'] as const) {
      await expect(agentSettingsPort.apply({ setting, value: 'rule-9' }, 'u-actor')).rejects.toMatchObject({
        code: 'invalid_input',
        message: expect.stringMatching(/ai_slot_model/),
      })
    }
    expect(m.updateSet).not.toHaveBeenCalled()
  })

  it('ai_active_provider on a provider never saved is invalid input, naming it', async () => {
    m.setActive.mockRejectedValueOnce(new LlmNotConfiguredError('No endpoint credential is saved.'))
    await expect(
      agentSettingsPort.apply({ setting: 'ai_active_provider', value: 'endpoint' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'invalid_input', message: 'No endpoint credential is saved.', details: { provider: 'endpoint' } })
  })

  it('ai_chat_model updates a saved provider row outside the pool namespace; the endpoint and unsaved providers fail loud', async () => {
    m.updateReturning.mockResolvedValue([{ provider: 'mistral' }])
    await agentSettingsPort.apply(
      { setting: 'ai_chat_model', provider: 'mistral', value: 'mistral-large' },
      'u-actor',
    )
    expect(m.updateSet).toHaveBeenCalledWith(expect.objectContaining({ modelChat: 'mistral-large' }))

    // CB1: the endpoint runs the company's chat slot; it has no free-text model
    await expect(
      agentSettingsPort.apply({ setting: 'ai_chat_model', provider: 'endpoint', value: 'openai/gpt-x' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringMatching(/ai_slot_model/) })

    m.updateReturning.mockResolvedValue([])
    await expect(
      agentSettingsPort.apply({ setting: 'ai_chat_model', provider: 'mistral', value: 'x' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'invalid_input', details: { provider: 'mistral' } })
  })

  // Picks are for the company's own key only (Opper-only, a2624265 / e2b764e8): without a saved endpoint it fails
  // loud before the pool check, which company-ai-settings.spec covers against an endpoint's list.
  it('ai_slot_model without a saved endpoint and key fails loud (invalid input says to save them first)', async () => {
    await expect(
      agentSettingsPort.apply({ setting: 'ai_slot_model', slot: 'chat', value: 'vendor/unvetted' }, 'u-actor'),
    ).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringMatching(/Save your endpoint and key/) })
  })
})
