import { describe, expect, it } from 'vitest'
import {
  CHOOSABLE_SLOTS,
  LOW_REASONING_ALLOWANCE,
  MODEL_POOL,
  MODEL_SLOTS,
  ModelNotInPoolError,
  ModelNotServedError,
  POOL_PROVIDERS,
  assertPoolModel,
  chatModels,
  chatOutputBudget,
  chatReasoning,
  endpointPool,
  endpointRouteFor,
  isPoolModel,
  isServedOn,
  modelMaxTools,
  modelSupportsTemperature,
  poolFor,
  providerRoute,
  recommendedModel,
  ttsSendsVoice,
} from './model-pool'

describe('the model pool', () => {
  it('has the five slots; four are dropdowns, embedding is fixed per install', () => {
    expect(MODEL_SLOTS).toEqual(['chat', 'stt', 'tts', 'decision', 'embedding'])
    expect(CHOOSABLE_SLOTS).toEqual(['chat', 'stt', 'tts', 'decision'])
  })

  it('recommends exactly one model per slot per provider wherever it serves the slot, and only a model it serves', () => {
    expect(POOL_PROVIDERS).toEqual(['endpoint', 'opper'])
    const served: Record<(typeof POOL_PROVIDERS)[number], readonly string[]> = {
      opper: ['chat', 'stt', 'tts', 'decision', 'embedding'],
      endpoint: ['chat', 'embedding'],
    }
    for (const provider of POOL_PROVIDERS) {
      for (const slot of MODEL_SLOTS) {
        const recommended = MODEL_POOL.filter((m) => m.slot === slot && m.recommendedOn?.includes(provider))
        if (!served[provider].includes(slot)) {
          expect(poolFor(slot, provider), `${slot} on ${provider}`).toEqual([])
          expect(recommended, `${slot} on ${provider}`).toHaveLength(0)
          expect(() => recommendedModel(slot, provider)).toThrow(/exactly one model/)
          continue
        }
        const pick = recommendedModel(slot, provider)
        expect(isServedOn(slot, pick, provider), `${slot} on ${provider}`).toBe(true)
        expect(recommended).toHaveLength(1)
      }
    }
  })

  it('eigenInference has an EU route for every model (owner, 2026-12-16: no data in the US) but the pinned-only ones and GPT-5 mini, which runs on own keys only (owner, 2026-12-22); speech and decisions are Opper only', () => {
    expect(MODEL_POOL.filter((m) => !m.pinnedOnly && !m.routes.opper).map((m) => m.id)).toEqual(['openai/gpt-5-mini'])
    for (const slot of ['stt', 'tts', 'decision'] as const) expect(poolFor(slot, 'endpoint'), slot).toEqual([])
    expect(recommendedModel('chat', 'endpoint')).toBe('~deepseek/deepseek-flash-latest')
    expect(recommendedModel('embedding', 'endpoint')).toBe('qwen/qwen3-embedding-8b')
    expect(MODEL_POOL.filter((m) => m.slot === 'embedding').map((m) => m.id)).toEqual(['qwen/qwen3-embedding-8b', 'openai/text-embedding-3-small'])
  })

  it('text-embedding-3-small only in very few cases (owner, 2026-12-17): kept for installs pinned to it, never offered or picked, never on eigenInference', () => {
    const small = MODEL_POOL.find((m) => m.id === 'openai/text-embedding-3-small')
    expect(small).toMatchObject({ slot: 'embedding', pinnedOnly: true, routes: { endpoint: 'openai/text-embedding-3-small' } })
    expect(small?.routes.opper).toBeUndefined()
    expect(small?.recommendedOn).toBeUndefined()
    expect(MODEL_POOL.filter((m) => m.pinnedOnly).map((m) => m.id)).toEqual(['openai/text-embedding-3-small'])
    expect(isPoolModel('embedding', 'openai/text-embedding-3-small')).toBe(true)
    for (const p of ['opper', 'endpoint'] as const) expect(poolFor('embedding', p).map((m) => m.id)).toEqual(['qwen/qwen3-embedding-8b'])
    expect(() => providerRoute('embedding', 'openai/text-embedding-3-small', 'opper')).toThrow(ModelNotServedError)
    // an endpoint listing only it offers nothing to pick; an install already pinned to it still routes there
    const onlySmall = new Set(['openai/text-embedding-3-small'])
    expect(endpointPool('embedding', onlySmall)).toEqual([])
    expect(endpointRouteFor('embedding', 'openai/text-embedding-3-small', onlySmall)).toEqual({ provider: 'endpoint', route: 'openai/text-embedding-3-small' })
  })

  it('carries the owner-decided models on Opper (2026-11-27): Voxtral speech, clef-flash decisions, all EU', () => {
    expect(recommendedModel('chat', 'opper')).toBe('~deepseek/deepseek-flash-latest')
    expect(recommendedModel('stt', 'opper')).toBe('mistral/voxtral-mini-transcribe-3-0')
    expect(recommendedModel('tts', 'opper')).toBe('mistral/voxtral-mini-tts-3-0')
    expect(recommendedModel('decision', 'opper')).toBe('ovhcloud/clef-flash')
    expect(recommendedModel('embedding', 'opper')).toBe('qwen/qwen3-embedding-8b')
    for (const id of ['mistral/voxtral-mini-transcribe-3-0', 'mistral/voxtral-mini-tts-3-0', 'ovhcloud/clef-flash']) {
      const entry = MODEL_POOL.find((m) => m.id === id)
      expect(entry, id).toMatchObject({ vettedOn: '2026-11-27', routes: { opper: id } })
      expect(entry!.routes.endpoint, id).toBeUndefined()
    }
  })

  it('routes every pool id on Opper to exactly the EU id the contract verified, and nothing else', () => {
    const opper = Object.fromEntries(MODEL_POOL.filter((m) => m.routes.opper).map((m) => [m.id, m.routes.opper]))
    expect(opper).toEqual({
      '~deepseek/deepseek-flash-latest': 'mistral/deepseek-v4-1-flash-1017',
      'qwen/qwen3.8-flash': 'alibaba:eu/qwen3.8-flash',
      'mistralai/mistral-large-4-0': 'mistral:eu/mistral-large-4',
      'qwen/qwen3-embedding-8b': 'ovhcloud/Qwen3-Embedding-8B',
      'mistral/voxtral-mini-transcribe-3-0': 'mistral/voxtral-mini-transcribe-3-0',
      'mistral/voxtral-mini-tts-3-0': 'mistral/voxtral-mini-tts-3-0',
      'ovhcloud/clef-flash': 'ovhcloud/clef-flash',
    })
  })

  it('an own endpoint routes by the canonical ids (a pool id is its endpoint route)', () => {
    for (const m of MODEL_POOL) if (m.routes.endpoint) expect(m.routes.endpoint).toBe(m.id)
    expect(providerRoute('chat', 'qwen/qwen3.8-flash', 'endpoint')).toBe('qwen/qwen3.8-flash')
  })

  it('a pool model the provider does not serve fails loud, telling the owner to pick another in Settings → AI', () => {
    expect(providerRoute('stt', 'mistral/voxtral-mini-transcribe-3-0', 'opper')).toBe('mistral/voxtral-mini-transcribe-3-0')
    expect(() => providerRoute('stt', 'mistral/voxtral-mini-transcribe-3-0', 'endpoint')).toThrow(ModelNotServedError)
    expect(() => providerRoute('tts', 'mistral/voxtral-mini-tts-3-0', 'endpoint')).toThrow(ModelNotServedError)
    expect(() => providerRoute('decision', 'ovhcloud/clef-flash', 'endpoint')).toThrow(
      /"ovhcloud\/clef-flash" is not available on your own endpoint for the decision slot.*Settings → AI/,
    )
    expect(() => providerRoute('embedding', 'qwen/qwen3-embedding-8b', 'opper')).not.toThrow()
    // outside the pool is still its own error
    expect(() => providerRoute('chat', 'vendor/unvetted', 'opper')).toThrow(ModelNotInPoolError)
  })

  it('serves every chat model on an own endpoint, and all but GPT-5 mini on eigenInference (own key only, owner 2026-12-22)', () => {
    for (const m of MODEL_POOL.filter((x) => x.slot === 'chat')) {
      expect(isServedOn('chat', m.id, 'endpoint'), m.id).toBe(true)
      expect(isServedOn('chat', m.id, 'opper'), m.id).toBe(m.id !== 'openai/gpt-5-mini')
    }
    expect(chatModels().map((m) => m.id)).toEqual(poolFor('chat', 'endpoint').map((m) => m.id))
    expect(chatModels()[0]).toMatchObject({ id: '~deepseek/deepseek-flash-latest', recommended: true })
  })

  it('every entry names the date it was vetted and why it is there', () => {
    for (const m of MODEL_POOL) {
      expect(m.vettedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(m.note.trim().length).toBeGreaterThan(0)
    }
  })

  it('a model is in the pool only for its own slot', () => {
    expect(isPoolModel('stt', 'mistral/voxtral-mini-transcribe-3-0')).toBe(true)
    expect(isPoolModel('chat', 'mistral/voxtral-mini-transcribe-3-0')).toBe(false)
  })

  it('a slot cannot hold a model outside the pool: validation fails loud', () => {
    expect(assertPoolModel('chat', '~deepseek/deepseek-flash-latest')).toBe('~deepseek/deepseek-flash-latest')
    expect(() => assertPoolModel('chat', 'vendor/unvetted-model')).toThrow(ModelNotInPoolError)
    expect(() => assertPoolModel('chat', 'vendor/unvetted-model')).toThrow(/not in the model pool for the chat slot/)
  })

  it('lists a slot for a provider: only what it serves, its recommendation first', () => {
    const chat = poolFor('chat', 'endpoint')
    expect(chat[0]!.recommendedOn).toContain('endpoint')
    expect(chat.every((m) => m.slot === 'chat')).toBe(true)
    expect(poolFor('stt', 'endpoint').map((m) => m.id)).toEqual([])
    expect(poolFor('stt', 'opper').map((m) => m.id)).toEqual(['mistral/voxtral-mini-transcribe-3-0'])
    expect(poolFor('decision', 'opper').map((m) => m.id)).toEqual(['ovhcloud/clef-flash'])
    expect(poolFor('embedding', 'opper').map((m) => m.id)).toEqual(['qwen/qwen3-embedding-8b'])
  })

  it('offers co-workers chat models from distinct families (AI Co-workers C2, vetted 2026-11-23)', () => {
    const widened = [
      'qwen/qwen3.8-flash',
      'mistralai/mistral-large-4-0',
    ]
    for (const id of widened) {
      const entry = MODEL_POOL.find((m) => m.id === id)
      expect(entry, id).toMatchObject({ slot: 'chat', vettedOn: '2026-11-23' })
      expect(entry?.recommendedOn, id).toBeUndefined()
    }
    const families = new Set(poolFor('chat', 'endpoint').map((m) => m.id.replace(/^~/, '').split('/')[0]))
    expect([...families].sort()).toEqual(['deepseek', 'mistralai', 'openai', 'qwen'])
  })

  it('holds no Google model and no Google route in any slot (owner, 2026-12-07)', () => {
    const ids = MODEL_POOL.flatMap((m) => [m.id, ...Object.values(m.routes)])
    expect(ids.filter((id) => /google|gemini|vertex/i.test(id))).toEqual([])
  })

  it('holds no Claude Sonnet model in any slot (owner, 2026-11-26: too expensive, never offered)', () => {
    expect(MODEL_POOL.filter((m) => m.id.startsWith('anthropic/claude-sonnet'))).toEqual([])
    expect(isPoolModel('chat', 'anthropic/claude-sonnet-5.5')).toBe(false)
  })

  it('keeps the chat recommendation where it was: the widened pool adds choices, not a new default', () => {
    expect(recommendedModel('chat', 'endpoint')).toBe('~deepseek/deepseek-flash-latest')
  })

  it('GPT-5 mini takes no temperature and at most 128 tools; the others take both', () => {
    for (const id of ['~deepseek/deepseek-flash-latest', 'qwen/qwen3.8-flash', 'mistralai/mistral-large-4-0', 'custom/unlisted']) {
      expect(modelSupportsTemperature(id), id).toBe(true)
      expect(modelMaxTools(id), id).toBeNull()
    }
    expect(modelSupportsTemperature('openai/gpt-5-mini')).toBe(false)
    expect(modelMaxTools('openai/gpt-5-mini')).toBe(128)
  })

  it('eigenInference runs no model of a US provider (owner, 2026-12-22)', () => {
    const ids = MODEL_POOL.flatMap((m) => (m.routes.opper ? [m.id, m.routes.opper] : []))
    expect(ids.filter((id) => /^~?(openai|azure|anthropic|google|vertexai|aws|bedrock|xai|x-ai|groq|cerebras|fireworks|together|meta-llama|nvidia|microsoft|amazon)[/:]/i.test(id))).toEqual([])
    expect(() => providerRoute('chat', 'openai/gpt-5-mini', 'opper')).toThrow(ModelNotServedError)
    // A company's own key keeps it, on an own Opper key too.
    expect(endpointRouteFor('chat', 'openai/gpt-5-mini', new Set(['openai/gpt-5-mini']))).toEqual({ provider: 'endpoint', route: 'openai/gpt-5-mini' })
    expect(endpointRouteFor('chat', 'openai/gpt-5-mini', new Set(['azure/gpt-5-mini']))).toEqual({ provider: 'opper', route: 'azure/gpt-5-mini' })
  })

  it('Voxtral TTS speaks in its own voice: the app voice is never sent to it', () => {
    expect(ttsSendsVoice('mistral/voxtral-mini-tts-3-0')).toBe(false)
    expect(MODEL_POOL.filter((m) => m.slot === 'tts').every((m) => !ttsSendsVoice(m.id))).toBe(true)
  })
})

describe("the company's own endpoint (GET /models decides the route)", () => {
  const opperIds = new Set(MODEL_POOL.flatMap((m) => (m.routes.opper ? [m.routes.opper] : [])))
  const canonicalIds = new Set(MODEL_POOL.flatMap((m) => (m.routes.endpoint ? [m.routes.endpoint] : [])))

  it('routes a pool model by the route id the endpoint lists, in that namespace', () => {
    expect(endpointRouteFor('embedding', 'qwen/qwen3-embedding-8b', opperIds)).toEqual({ provider: 'opper', route: 'ovhcloud/Qwen3-Embedding-8B' })
    expect(endpointRouteFor('embedding', 'qwen/qwen3-embedding-8b', canonicalIds)).toEqual({ provider: 'endpoint', route: 'qwen/qwen3-embedding-8b' })
    expect(endpointRouteFor('decision', 'ovhcloud/clef-flash', opperIds)).toEqual({ provider: 'opper', route: 'ovhcloud/clef-flash' })
  })

  it('takes the first namespace (POOL_PROVIDERS order) when the endpoint lists both route ids', () => {
    const both = new Set([...opperIds, ...canonicalIds])
    expect(endpointRouteFor('chat', '~deepseek/deepseek-flash-latest', both)).toEqual({ provider: 'endpoint', route: '~deepseek/deepseek-flash-latest' })
  })

  it('matches exact ids only: null when none of the routes is listed, never a near name', () => {
    expect(endpointRouteFor('decision', 'ovhcloud/clef-flash', canonicalIds)).toBeNull()
    expect(endpointRouteFor('embedding', 'qwen/qwen3-embedding-8b', new Set(['ovhcloud/qwen3-embedding-8b', 'qwen/qwen3-embedding-8b:free']))).toBeNull()
    expect(() => endpointRouteFor('chat', 'vendor/unvetted', opperIds)).toThrow(ModelNotInPoolError)
  })

  it('lists the pool models an endpoint lists for a slot, a recommended model first', () => {
    expect(endpointPool('decision', canonicalIds)).toEqual([])
    expect(endpointPool('stt', opperIds).map((m) => m.id)).toEqual(['mistral/voxtral-mini-transcribe-3-0'])
    const chat = endpointPool('chat', new Set(['mistral:eu/mistral-large-4', 'mistral/deepseek-v4-1-flash-1017']))
    expect(chat.map((m) => m.id)).toEqual(['~deepseek/deepseek-flash-latest', 'mistralai/mistral-large-4-0'])
  })
})

describe('vision (images and PDFs, vision.ts)', () => {
  it('names exactly one vision pick per provider, a chat model that reads images and is served there', async () => {
    const { MODEL_POOL: pool, POOL_PROVIDERS: providers } = await import('./model-pool')
    for (const provider of providers) {
      const picks = pool.filter((m) => m.slot === 'chat' && m.visionPickOn?.includes(provider))
      expect(picks, provider).toHaveLength(1)
      expect(picks[0]!.readsImages).toBe(true)
      expect(picks[0]!.routes[provider]).toBeDefined()
    }
  })

  it('keeps a chat model that reads images; routes a text-only one to the pick', async () => {
    const { visionModel } = await import('./model-pool')
    expect(visionModel('mistralai/mistral-large-4-0', 'endpoint')).toBe('mistralai/mistral-large-4-0')
    expect(visionModel('openai/gpt-5-mini', 'endpoint')).toBe('openai/gpt-5-mini')
    expect(visionModel('~deepseek/deepseek-flash-latest', 'endpoint')).toBe('mistralai/mistral-large-4-0')
    expect(visionModel('~deepseek/deepseek-flash-latest', 'opper')).toBe('mistralai/mistral-large-4-0')
    expect(visionModel('qwen/qwen3.8-flash', 'opper')).toBe('mistralai/mistral-large-4-0')
  })
})

describe('chat output budget (wish e7ac122f: reasoning ate the whole max_tokens)', () => {
  const deepseek = MODEL_POOL.find((m) => m.id === '~deepseek/deepseek-flash-latest')!

  it('a thinking model at its default gets its whole reasoning allowance on top of the text budget', () => {
    expect(deepseek.reasoningBudget).toBeGreaterThan(0)
    expect(chatOutputBudget(deepseek.id, 8192, 'model-default')).toBe(8192 + deepseek.reasoningBudget!)
  })

  it('a low effort gets a small allowance, no thinking gets none', () => {
    expect(LOW_REASONING_ALLOWANCE).toBeLessThan(deepseek.reasoningBudget!)
    expect(chatOutputBudget(deepseek.id, 8192, 'low')).toBe(8192 + LOW_REASONING_ALLOWANCE)
    expect(chatOutputBudget(deepseek.id, 8192, 'none')).toBe(8192)
  })

  it('a model without thinking, or outside the pool, sends the text budget as is', () => {
    expect(chatOutputBudget('mistralai/mistral-large-4-0', 8192, 'model-default')).toBe(8192)
    expect(chatOutputBudget('mistralai/mistral-large-4-0', 8192, 'low')).toBe(8192)
    expect(chatOutputBudget('gpt-test', 256, 'model-default')).toBe(256)
  })
})

describe('reasoning effort on the wire (owner, 2026-12-15: thinking is billed as output)', () => {
  const deepseek = '~deepseek/deepseek-flash-latest'

  it('Opper takes a top-level reasoning_effort (verified live on DeepSeek V4.1 Flash)', () => {
    expect(chatReasoning(deepseek, 'opper', 'none')).toEqual({ applied: 'none', body: { reasoning_effort: 'none' } })
    expect(chatReasoning(deepseek, 'opper', 'low')).toEqual({ applied: 'low', body: { reasoning_effort: 'low' } })
  })

  it("a company's own endpoint gets no effort field: there is none every gateway takes", () => {
    for (const effort of ['none', 'low'] as const) expect(chatReasoning(deepseek, 'endpoint', effort)).toEqual({ applied: 'model-default', body: {} })
    for (const m of MODEL_POOL) expect(m.reasoningEffortOn ?? [], m.id).not.toContain('endpoint')
  })

  it('model-default sends nothing, and the model keeps its whole allowance', () => {
    expect(chatReasoning(deepseek, 'opper', 'model-default')).toEqual({ applied: 'model-default', body: {} })
  })

  it('sends nothing outside the pool, to a model that does not think, or where the field is not verified', () => {
    const asIs = { applied: 'model-default', body: {} }
    // A company's own provider outside the pool's namespace (no pool model, no pool provider).
    expect(chatReasoning(null, null, 'none')).toEqual(asIs)
    expect(chatReasoning('mistralai/mistral-large-4-0', 'opper', 'none')).toEqual(asIs)
    // qwen3.8-flash: no verified effort field.
    expect(chatReasoning('qwen/qwen3.8-flash', 'endpoint', 'none')).toEqual(asIs)
    expect(chatReasoning('qwen/qwen3.8-flash', 'opper', 'low')).toEqual(asIs)
  })

  it('names an effort only for thinking chat models, on providers that serve them', () => {
    for (const m of MODEL_POOL) {
      if (!m.reasoningEffortOn) continue
      expect(m.slot, m.id).toBe('chat')
      expect(m.reasoningBudget, m.id).toBeGreaterThan(0)
      for (const provider of m.reasoningEffortOn) expect(m.routes[provider], `${m.id} on ${provider}`).toBeDefined()
    }
  })
})
