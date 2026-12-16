import type { CompanyAiSettings } from './company-ai'
import type { ResolvedLlmConfig } from './types'
import { describe, expect, it, vi } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import { ModelNotInPoolError, ModelNotServedError } from './model-pool'
import { companyPoolProvider, companySlotSource, resolveSlot, slotRoute, type SlotDeps } from './slots'

vi.mock('$lib/server/env/private-env', () => ({ env: { DATABASE_URL: 'postgres://test@localhost:5433/test' } }))

function config(provider: string, over: Partial<ResolvedLlmConfig> = {}): ResolvedLlmConfig {
  return {
    provider,
    baseUrl: `https://${provider}.example/v1`,
    apiKey: `key-${provider}`,
    modelChat: null,
    modelEmbedding: null,
    // eigenInference is Opper only (owner 2026-12-16): its base is Opper's …/v3/compat.
    ...(provider === 'platform' ? { eigenInferenceProvider: 'opper' as const, baseUrl: 'https://api.opper.ai/v3/compat' } : {}),
    ...over,
  }
}

const opper = (over: Partial<ResolvedLlmConfig> = {}) =>
  config('platform', { baseUrl: 'https://api.opper.ai/v3/compat', eigenInferenceProvider: 'opper', ...over })

function settings(over: Partial<CompanyAiSettings> = {}): CompanyAiSettings {
  return {
    useEigenInference: true,
    picks: { chat: null, stt: null, tts: null, decision: null },
    embeddingModel: null,
    ...over,
  }
}

function deps(over: Partial<SlotDeps> = {}, company: CompanyAiSettings = settings()): SlotDeps {
  return {
    readCompanyAi: async () => company,
    pinEmbeddingModel: async (model) => model,
    eigenInference: async () => config('platform'),
    companyOwnerId: async () => 'owner-olga',
    byokActive: async () => config('endpoint'),
    harnessAccount: () => undefined,
    harnessUsesOwnKey: async () => false,
    ...over,
  }
}

describe('resolveSlot: one resolution for every model call, for the company', () => {
  it('eigenInference on: every slot goes to the hosting endpoint on Opper, never on an OpenRouter id', async () => {
    const d = deps()
    for (const slot of ['chat', 'stt', 'tts', 'decision', 'embedding'] as const) {
      const target = await resolveSlot(slot, 'member-ony', d)
      expect(target).toMatchObject({ slot, source: 'eigeninference', pool: 'opper' })
      expect(target.config.provider).toBe('platform')
    }
  })

  it("eigenInference on Opper: a slot with no pick runs on Opper's recommendation, sent as its EU id", async () => {
    const d = deps({ eigenInference: async () => opper() })
    for (const [slot, model, route] of [
      ['chat', '~deepseek/deepseek-flash-latest', 'mistral/deepseek-v4-1-flash-1017'],
      ['stt', 'mistral/voxtral-mini-transcribe-3-0', 'mistral/voxtral-mini-transcribe-3-0'],
      ['tts', 'mistral/voxtral-mini-tts-3-0', 'mistral/voxtral-mini-tts-3-0'],
      ['decision', 'ovhcloud/clef-flash', 'ovhcloud/clef-flash'],
      ['embedding', 'qwen/qwen3-embedding-8b', 'ovhcloud/Qwen3-Embedding-8B'],
    ] as const) {
      await expect(resolveSlot(slot, 'u', d)).resolves.toMatchObject({ slot, source: 'eigeninference', model, pool: 'opper', route })
    }
  })

  it('eigenInference ignores the company\'s stored picks: we choose its models (picks are for its own key)', async () => {
    const picks = { chat: 'openai/gpt-5-mini', stt: 'qwen/qwen3-asr-1.7b', tts: null, decision: 'typesafe/jev-1.13' }
    const d = deps({ eigenInference: async () => opper() }, settings({ picks }))
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: '~deepseek/deepseek-flash-latest', route: 'mistral/deepseek-v4-1-flash-1017' })
    await expect(resolveSlot('stt', 'u', d)).resolves.toMatchObject({ model: 'mistral/voxtral-mini-transcribe-3-0' })
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ model: 'ovhcloud/clef-flash' })
    const byDefault = deps({}, settings({ picks }))
    await expect(resolveSlot('chat', 'u', byDefault)).resolves.toMatchObject({ source: 'eigeninference', model: '~deepseek/deepseek-flash-latest' })
  })

  it('eigenInference on Opper: the pinned embedding model maps to its Opper route; text-embedding-3-small fails loud', async () => {
    const pinnedQwen = deps({ eigenInference: async () => opper() }, settings({ embeddingModel: 'qwen/qwen3-embedding-8b' }))
    await expect(resolveSlot('embedding', 'u', pinnedQwen)).resolves.toMatchObject({ route: 'ovhcloud/Qwen3-Embedding-8B' })
    const pinnedOpenAi = deps({ eigenInference: async () => opper() }, settings({ embeddingModel: 'openai/text-embedding-3-small' }))
    await expect(resolveSlot('embedding', 'u', pinnedOpenAi)).rejects.toBeInstanceOf(ModelNotServedError)
    // never pinned on Opper either: the provisioned model must be one Opper serves
    const pin = vi.fn(async (m: string) => m)
    const provisioned = deps({ eigenInference: async () => opper({ modelEmbedding: 'openai/text-embedding-3-small' }), pinEmbeddingModel: pin })
    await expect(resolveSlot('embedding', 'u', provisioned)).rejects.toBeInstanceOf(ModelNotServedError)
    expect(pin).not.toHaveBeenCalled()
  })

  it('a per-call chat model (a co-worker) is sent under the provider id, or fails loud when the provider lacks it', async () => {
    const target = await resolveSlot('chat', 'u', deps({ eigenInference: async () => opper() }))
    expect(slotRoute(target, 'qwen/qwen3.8-flash')).toBe('alibaba:eu/qwen3.8-flash')
    expect(() => slotRoute(target, 'vendor/unvetted')).toThrow(ModelNotInPoolError)
    // The company's own key routes by OpenRouter's ids (BYOK unchanged).
    const ownKey = await resolveSlot('chat', 'u', deps({}, settings({ useEigenInference: false })))
    expect(slotRoute(ownKey, 'qwen/qwen3.8-flash')).toBe('qwen/qwen3.8-flash')
  })

  it("the company's pool provider: eigenInference's provider when on, OpenRouter on its own key", async () => {
    expect(await companyPoolProvider(null, deps({ eigenInference: async () => opper() }))).toBe('opper')
    expect(await companyPoolProvider(null, deps())).toBe('opper')
    expect(await companyPoolProvider(null, deps({ eigenInference: async () => opper() }, settings({ useEigenInference: false })))).toBe('openrouter')
  })

  it('an eigenInference config that names no provider is a bug: fails loud', async () => {
    const d = deps({ eigenInference: async () => ({ ...config('platform'), eigenInferenceProvider: undefined }) })
    await expect(resolveSlot('chat', 'u', d)).rejects.toThrow(/names no provider/)
  })

  it('eigenInference is one credential for every slot, whoever the owner is', async () => {
    const eigenInference = vi.fn(async () => config('platform'))
    const companyOwnerId = vi.fn(async () => 'owner-olga')
    const d = deps({ eigenInference, companyOwnerId })
    await resolveSlot('chat', 'u', d)
    await resolveSlot('decision', 'u', d)
    expect(eigenInference).toHaveBeenCalledTimes(2)
    expect(companyOwnerId).not.toHaveBeenCalled()
  })

  it("own key: the owner's provider, whoever triggered the call (a member's settings never count)", async () => {
    const byokActive = vi.fn(async () => config('endpoint'))
    const target = await resolveSlot('chat', 'member-ony', deps({ byokActive }, settings({ useEigenInference: false })))
    expect(target.source).toBe('byok')
    expect(byokActive).toHaveBeenCalledWith('owner-olga')
  })

  it('own key: every slot runs on the endpoint with the pool pick, speech and Jev included', async () => {
    const byokActive = vi.fn(async () => config('endpoint'))
    const d = deps({ byokActive }, settings({ useEigenInference: false }))
    for (const [slot, model] of [
      ['chat', '~deepseek/deepseek-flash-latest'],
      ['stt', 'qwen/qwen3-asr-1.7b'],
      ['tts', 'qwen/qwen-audio-3.0-tts-flash'],
      ['decision', 'typesafe/jev-1.13'],
      ['embedding', 'qwen/qwen3-embedding-8b'],
    ] as const) {
      const target = await resolveSlot(slot, 'member-ony', d)
      expect(target).toMatchObject({ slot, source: 'byok', model, pool: 'openrouter', route: model, config: { provider: 'endpoint' } })
    }
    expect(byokActive).toHaveBeenCalledTimes(5)
    expect(byokActive).toHaveBeenCalledWith('owner-olga')
  })

  it('an onboarding provider outside the pool namespace routes chat by its own saved model: model null', async () => {
    const d = deps({ byokActive: async () => config('groq', { modelChat: 'llama-3' }) }, settings({ useEigenInference: false }))
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: null, config: { provider: 'groq' } })
  })

  it('an onboarding provider outside the pool namespace cannot serve speech or Jev: fails loud', async () => {
    const d = deps({ byokActive: async () => config('groq', { modelChat: 'llama-3' }) }, settings({ useEigenInference: false }))
    for (const slot of ['stt', 'tts', 'decision'] as const) {
      await expect(resolveSlot(slot, 'u', d)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    }
  })

  it('on its own key, a pick that is in the pool is used', async () => {
    const d = deps({}, settings({ useEigenInference: false, picks: { chat: 'openai/gpt-5-mini', stt: null, tts: null, decision: null } }))
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: 'openai/gpt-5-mini' })
  })

  it('on its own key, a stored pick outside the pool fails loud (no silent substitute)', async () => {
    const d = deps({}, settings({ useEigenInference: false, picks: { chat: 'vendor/unvetted', stt: null, tts: null, decision: null } }))
    await expect(resolveSlot('chat', 'u', d)).rejects.toBeInstanceOf(ModelNotInPoolError)
  })

  it('embedding: an install that already embeds with a pool model keeps it (pinned once)', async () => {
    const pin = vi.fn(async (m: string) => m)
    const d = deps(
      { eigenInference: async () => config('platform', { modelEmbedding: 'qwen/qwen3-embedding-8b' }), pinEmbeddingModel: pin },
    )
    await expect(resolveSlot('embedding', 'u', d)).resolves.toMatchObject({ model: 'qwen/qwen3-embedding-8b' })
    expect(pin).toHaveBeenCalledWith('qwen/qwen3-embedding-8b')
  })

  it('embedding: once pinned, the pin wins and nothing is pinned again', async () => {
    const pin = vi.fn(async (m: string) => m)
    const d = deps(
      { eigenInference: async () => config('platform', { modelEmbedding: 'openai/text-embedding-3-small' }), pinEmbeddingModel: pin },
      settings({ embeddingModel: 'qwen/qwen3-embedding-8b' }),
    )
    await expect(resolveSlot('embedding', 'u', d)).resolves.toMatchObject({ model: 'qwen/qwen3-embedding-8b' })
    expect(pin).not.toHaveBeenCalled()
  })

  it('embedding: an install that embeds with a model outside the pool fails loud instead of re-embedding silently', async () => {
    const d = deps({ eigenInference: async () => config('platform', { modelEmbedding: 'vendor/embed-x' }) })
    await expect(resolveSlot('embedding', 'u', d)).rejects.toBeInstanceOf(ModelNotInPoolError)
  })

  it('own key without an owner fails loud', async () => {
    const d = deps({ companyOwnerId: async () => null }, settings({ useEigenInference: false }))
    await expect(resolveSlot('chat', 'u', d)).rejects.toBeInstanceOf(LlmNotConfiguredError)
  })

  it('eigenInference without a credential fails loud with its own error, never another path', async () => {
    const d = deps({
      eigenInference: async () => {
        throw new LlmNotConfiguredError('not connected')
      },
      byokActive: async () => {
        throw new Error('must not fall to the own-key path')
      },
    })
    await expect(resolveSlot('chat', 'u', d)).rejects.toThrow('not connected')
  })

  it("a benchmark/eval harness tenant runs on its operator's account and billing mode", async () => {
    const byokActive = vi.fn(async () => config('endpoint'))
    const d = deps({ harnessAccount: () => 'eval-runner-operator', harnessUsesOwnKey: async () => true, byokActive })
    expect(await companySlotSource('eval-corpus-x', d)).toBe('byok')
    await resolveSlot('chat', 'eval-corpus-x', d)
    expect(byokActive).toHaveBeenCalledWith('eval-runner-operator')
  })

  it('the decision slot (Jev) is stored and resolvable; nothing calls it before CB2', async () => {
    const d = deps({}, settings({ useEigenInference: false }))
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ model: 'typesafe/jev-1.13', source: 'byok' })
  })
})
