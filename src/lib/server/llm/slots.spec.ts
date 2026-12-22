import type { CompanyAiSettings } from './company-ai'
import type { ResolvedLlmConfig } from './types'
import { describe, expect, it, vi } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import { MODEL_POOL, ModelNotInPoolError } from './model-pool'
import { companyEndpointModels, companySlotSource, resolveSlot, slotRoute, type SlotDeps } from './slots'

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

/** What an Opper key's endpoint lists (GET /models): the pool's Opper routes, every slot. */
const OPPER_LISTED: ReadonlySet<string> = new Set(MODEL_POOL.flatMap((m) => (m.routes.opper ? [m.routes.opper] : [])))
/** What an own gateway on the canonical ids lists of the pool: chat and embedding ids only. */
const CANONICAL_LISTED: ReadonlySet<string> = new Set(MODEL_POOL.flatMap((m) => (m.routes.endpoint ? [m.routes.endpoint] : [])))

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
    endpointModels: async () => OPPER_LISTED,
    ...over,
  }
}

const ownKey = (over: Partial<SlotDeps> = {}, company: Partial<CompanyAiSettings> = {}) =>
  deps(over, settings({ useEigenInference: false, ...company }))

describe('resolveSlot: one resolution for every model call, for the company', () => {
  it('eigenInference on: every slot goes to the hosting endpoint on Opper, never on a canonical id', async () => {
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
    const picks = { chat: 'qwen/qwen3.8-flash', stt: 'mistral/voxtral-mini-transcribe-3-0', tts: null, decision: 'ovhcloud/clef-flash' }
    const d = deps({ eigenInference: async () => opper() }, settings({ picks }))
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: '~deepseek/deepseek-flash-latest', route: 'mistral/deepseek-v4-1-flash-1017' })
    await expect(resolveSlot('stt', 'u', d)).resolves.toMatchObject({ model: 'mistral/voxtral-mini-transcribe-3-0' })
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ model: 'ovhcloud/clef-flash' })
    const byDefault = deps({}, settings({ picks }))
    await expect(resolveSlot('chat', 'u', byDefault)).resolves.toMatchObject({ source: 'eigeninference', model: '~deepseek/deepseek-flash-latest' })
  })

  it('eigenInference on Opper: the pinned embedding model maps to its Opper route', async () => {
    const pinnedQwen = deps({ eigenInference: async () => opper() }, settings({ embeddingModel: 'qwen/qwen3-embedding-8b' }))
    await expect(resolveSlot('embedding', 'u', pinnedQwen)).resolves.toMatchObject({ route: 'ovhcloud/Qwen3-Embedding-8B' })
  })

  it('an install pinned to an embedding model outside the pool fails loud on eigenInference, and keeps running on its own key', async () => {
    const pin = vi.fn(async (m: string) => m)
    const endpointModels = vi.fn(async () => OPPER_LISTED)
    const d = deps({ eigenInference: async () => opper(), pinEmbeddingModel: pin }, settings({ embeddingModel: 'openai/old-embedding' }))
    const err = await resolveSlot('embedding', 'u', d).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect((err as Error).message).toMatch(/"openai\/old-embedding", which eigenInference does not run.*qwen\/qwen3-embedding-8b/)
    // on the company's own key it is the company's model and goes out as chosen
    const own = ownKey({ pinEmbeddingModel: pin, endpointModels }, { embeddingModel: 'openai/old-embedding' })
    await expect(resolveSlot('embedding', 'u', own)).resolves.toMatchObject({ route: 'openai/old-embedding' })
    expect(pin).not.toHaveBeenCalled()
  })

  it('text-embedding-3-small only in very few cases: an install already embedding with it keeps it on its own key; never a new pick, never on eigenInference', async () => {
    const small = 'openai/text-embedding-3-small'
    // pinned already, own key listing it: keeps running there
    const pinned = ownKey({ endpointModels: async () => CANONICAL_LISTED }, { embeddingModel: small })
    await expect(resolveSlot('embedding', 'u', pinned)).resolves.toMatchObject({ model: small, route: small })
    // first resolution, the saved key embeds with it: pinned (its vectors were made with it)
    const pin = vi.fn(async (m: string) => m)
    const saved = ownKey({ byokActive: async () => config('endpoint', { modelEmbedding: small }), endpointModels: async () => CANONICAL_LISTED, pinEmbeddingModel: pin })
    const first = await resolveSlot('embedding', 'u', saved)
    expect(first).toMatchObject({ model: small })
    expect(pin).not.toHaveBeenCalled()
    await first.pin!()
    expect(pin).toHaveBeenCalledWith(small)
    // a fresh install never gets it, even on an endpoint that lists it
    const fresh = vi.fn(async (m: string) => m)
    const target = await resolveSlot('embedding', 'u', ownKey({ endpointModels: async () => CANONICAL_LISTED, pinEmbeddingModel: fresh }))
    expect(target).toMatchObject({ model: 'qwen/qwen3-embedding-8b' })
    await target.pin!()
    expect(fresh).toHaveBeenCalledWith('qwen/qwen3-embedding-8b')
    const onlySmall = await resolveSlot('embedding', 'u', ownKey({ endpointModels: async () => new Set([small]) })).catch((e: unknown) => e)
    expect(onlySmall).toBeInstanceOf(LlmNotConfiguredError)
    // eigenInference (Opper, EU) never calls it
    await expect(resolveSlot('embedding', 'u', deps({ eigenInference: async () => opper() }, settings({ embeddingModel: small })))).rejects.toThrow()
  })

  it('eigenInference on Opper: a provisioned embedding model is pinned only once routed (never one Opper lacks)', async () => {
    const pin = vi.fn(async (m: string) => m)
    const provisioned = deps({ eigenInference: async () => opper({ modelEmbedding: 'qwen/qwen3-embedding-8b' }), pinEmbeddingModel: pin })
    const target = await resolveSlot('embedding', 'u', provisioned)
    expect(target).toMatchObject({ route: 'ovhcloud/Qwen3-Embedding-8B' })
    // Nothing is fixed until a vector exists.
    expect(pin).not.toHaveBeenCalled()
    await target.pin!()
    expect(pin).toHaveBeenCalledWith('qwen/qwen3-embedding-8b')
  })

  it('a per-call chat model (a co-worker) is sent under the provider id, or fails loud when the provider lacks it', async () => {
    const target = await resolveSlot('chat', 'u', deps({ eigenInference: async () => opper() }))
    expect(slotRoute(target, 'qwen/qwen3.8-flash')).toBe('alibaba:eu/qwen3.8-flash')
    expect(() => slotRoute(target, 'vendor/unvetted')).toThrow(ModelNotInPoolError)
    // The company's own key routes by the ids its endpoint lists.
    const onCanonical = await resolveSlot('chat', 'u', ownKey({ endpointModels: async () => CANONICAL_LISTED }))
    expect(slotRoute(onCanonical, 'qwen/qwen3.8-flash')).toBe('qwen/qwen3.8-flash')
    const onOpperKey = await resolveSlot('chat', 'u', ownKey())
    expect(slotRoute(onOpperKey, 'qwen/qwen3.8-flash')).toBe('alibaba:eu/qwen3.8-flash')
    const narrow = await resolveSlot('chat', 'u', ownKey({ endpointModels: async () => new Set(['mistral/deepseek-v4-1-flash-1017']) }))
    expect(() => slotRoute(narrow, 'qwen/qwen3.8-flash')).toThrow(LlmNotConfiguredError)
    expect(() => slotRoute(narrow, 'qwen/qwen3.8-flash')).toThrow(/Your endpoint does not list "qwen\/qwen3.8-flash" for chat/)
  })

  it("the company endpoint's model list: read on its own key, null when the key is not an endpoint or none is saved", async () => {
    const endpointModels = vi.fn(async () => OPPER_LISTED)
    expect(await companyEndpointModels(null, ownKey({ endpointModels }))).toEqual({ baseUrl: 'https://endpoint.example/v1', listed: OPPER_LISTED })
    expect(endpointModels).toHaveBeenCalledWith(expect.objectContaining({ provider: 'endpoint', baseUrl: 'https://endpoint.example/v1' }))
    expect(await companyEndpointModels(null, ownKey({ byokActive: async () => config('groq') }))).toBeNull()
    const none = ownKey({
      byokActive: async () => {
        throw new LlmNotConfiguredError('no key saved')
      },
    })
    expect(await companyEndpointModels(null, none)).toBeNull()
    // a list that cannot be read is never "no endpoint"
    const broken = ownKey({
      endpointModels: async () => {
        throw new LlmNotConfiguredError('endpoint answered 500')
      },
    })
    await expect(companyEndpointModels(null, broken)).rejects.toThrow('endpoint answered 500')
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

  it("own key on an Opper endpoint: every slot runs there under the Opper id the endpoint lists, speech and decisions included", async () => {
    const byokActive = vi.fn(async () => config('endpoint'))
    const endpointModels = vi.fn(async () => OPPER_LISTED)
    const d = ownKey({ byokActive, endpointModels })
    for (const [slot, model, route] of [
      ['chat', '~deepseek/deepseek-flash-latest', 'mistral/deepseek-v4-1-flash-1017'],
      ['stt', 'mistral/voxtral-mini-transcribe-3-0', 'mistral/voxtral-mini-transcribe-3-0'],
      ['tts', 'mistral/voxtral-mini-tts-3-0', 'mistral/voxtral-mini-tts-3-0'],
      ['decision', 'ovhcloud/clef-flash', 'ovhcloud/clef-flash'],
      ['embedding', 'qwen/qwen3-embedding-8b', 'ovhcloud/Qwen3-Embedding-8B'],
    ] as const) {
      const target = await resolveSlot(slot, 'member-ony', d)
      expect(target).toMatchObject({ slot, source: 'byok', model, pool: 'opper', route, config: { provider: 'endpoint' } })
      expect(target.listed).toBe(OPPER_LISTED)
    }
    expect(byokActive).toHaveBeenCalledTimes(5)
    expect(byokActive).toHaveBeenCalledWith('owner-olga')
    expect(endpointModels).toHaveBeenCalledWith(expect.objectContaining({ provider: 'endpoint' }))
  })

  it('own key on an endpoint with the canonical ids: chat and embeddings run on its ids; decisions and speech fail loud until a model is chosen', async () => {
    const d = ownKey({ endpointModels: async () => CANONICAL_LISTED })
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: '~deepseek/deepseek-flash-latest', pool: 'endpoint', route: '~deepseek/deepseek-flash-latest' })
    await expect(resolveSlot('embedding', 'u', d)).resolves.toMatchObject({ model: 'qwen/qwen3-embedding-8b', pool: 'endpoint', route: 'qwen/qwen3-embedding-8b' })
    const decision = await resolveSlot('decision', 'u', d).catch((e: unknown) => e)
    expect(decision).toBeInstanceOf(LlmNotConfiguredError)
    expect((decision as Error).message).toContain('No model is chosen for decisions.')
    await expect(resolveSlot('stt', 'u', d)).rejects.toThrow('No model is chosen for speech to text.')
    await expect(resolveSlot('tts', 'u', d)).rejects.toThrow('No model is chosen for text to speech.')
  })

  it("own key: a pick the endpoint does not list fails loud, never swapped for one it lists", async () => {
    const d = ownKey(
      { endpointModels: async () => new Set(['mistral/deepseek-v4-1-flash-1017', 'ovhcloud/clef-flash']) },
      { picks: { chat: 'qwen/qwen3.8-flash', stt: null, tts: null, decision: null } },
    )
    await expect(resolveSlot('chat', 'u', d)).rejects.toThrow(
      'Your endpoint does not list "qwen/qwen3.8-flash" for chat. An owner or admin chooses another model in Settings → AI provider.',
    )
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ model: 'ovhcloud/clef-flash' })
  })

  it('own key: an endpoint whose model list cannot be read fails the call loud', async () => {
    const d = ownKey({
      endpointModels: async () => {
        throw new LlmNotConfiguredError('The company endpoint answered 401 to https://endpoint.example/v1/models, so its models are unknown.')
      },
    })
    await expect(resolveSlot('chat', 'u', d)).rejects.toThrow(/answered 401/)
  })

  it('an onboarding provider outside the pool namespace routes chat by its own saved model: model null', async () => {
    const d = deps({ byokActive: async () => config('groq', { modelChat: 'llama-3' }) }, settings({ useEigenInference: false }))
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: null, config: { provider: 'groq' } })
  })

  it('an onboarding provider outside the pool namespace cannot serve speech or the decision model: fails loud', async () => {
    const d = deps({ byokActive: async () => config('groq', { modelChat: 'llama-3' }) }, settings({ useEigenInference: false }))
    for (const slot of ['stt', 'tts', 'decision'] as const) {
      await expect(resolveSlot(slot, 'u', d)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    }
  })

  it('on its own key, a pick that is in the pool is used', async () => {
    const d = ownKey({}, { picks: { chat: 'qwen/qwen3.8-flash', stt: null, tts: null, decision: null } })
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: 'qwen/qwen3.8-flash', route: 'alibaba:eu/qwen3.8-flash' })
  })

  it('on its own key every slot runs on whichever model the company chose, sent exactly as chosen (owner, 2026-12-22)', async () => {
    const d = ownKey({}, { picks: { chat: 'gpt-5', stt: 'whisper-1', tts: 'tts-1', decision: 'gpt-5' }, embeddingModel: 'text-embedding-3-large', ttsVoice: 'alloy' })
    await expect(resolveSlot('chat', 'u', d)).resolves.toMatchObject({ model: 'gpt-5', route: 'gpt-5' })
    await expect(resolveSlot('stt', 'u', d)).resolves.toMatchObject({ route: 'whisper-1' })
    await expect(resolveSlot('tts', 'u', d)).resolves.toMatchObject({ route: 'tts-1', voice: 'alloy' })
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ route: 'gpt-5' })
    await expect(resolveSlot('embedding', 'u', d)).resolves.toMatchObject({ route: 'text-embedding-3-large' })
  })

  it('embedding: an install that already embeds with a pool model keeps it (pinned once)', async () => {
    const pin = vi.fn(async (m: string) => m)
    const d = deps(
      { eigenInference: async () => config('platform', { modelEmbedding: 'qwen/qwen3-embedding-8b' }), pinEmbeddingModel: pin },
    )
    const target = await resolveSlot('embedding', 'u', d)
    expect(target).toMatchObject({ model: 'qwen/qwen3-embedding-8b' })
    await target.pin!()
    expect(pin).toHaveBeenCalledWith('qwen/qwen3-embedding-8b')
  })

  it('embedding: once pinned, the pin wins and nothing is pinned again', async () => {
    const pin = vi.fn(async (m: string) => m)
    const d = deps(
      { eigenInference: async () => config('platform', { modelEmbedding: 'qwen/qwen3-embedding-8b' }), pinEmbeddingModel: pin },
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

  it('the decision slot is stored and resolvable on an endpoint that lists the decision model', async () => {
    const d = ownKey()
    await expect(resolveSlot('decision', 'u', d)).resolves.toMatchObject({ model: 'ovhcloud/clef-flash', source: 'byok' })
  })
})
