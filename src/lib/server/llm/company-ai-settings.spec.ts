import type { CompanyAiSettings, CompanyAiStore } from './company-ai'
import { describe, expect, it, vi } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import { MODEL_POOL } from './model-pool'
import {
  CompanyAiInputError,
  type EndpointModels,
  readCompanyAiView,
  setCompanySlotModel,
  setCompanyUseEigenInference,
} from './company-ai-settings'

const { mockEnv } = vi.hoisted(() => ({
  mockEnv: { DATABASE_URL: 'postgres://test@localhost:5433/test' } as Record<string, string>,
}))
vi.mock('$lib/server/env/private-env', () => ({ env: mockEnv }))

function memoryStore(initial: Partial<CompanyAiSettings> = {}): CompanyAiStore & { state: CompanyAiSettings } {
  const state: CompanyAiSettings = {
    useEigenInference: true,
    picks: { chat: null, stt: null, tts: null, decision: null },
    embeddingModel: null,
    ...initial,
  }
  return {
    state,
    read: async () => structuredClone(state),
    setUseEigenInference: async (on) => {
      state.useEigenInference = on
    },
    setPick: async (slot, model) => {
      state.picks[slot] = model
    },
    pinEmbeddingModel: async (model) => (state.embeddingModel ??= model),
  }
}

const OPPER_LISTED: ReadonlySet<string> = new Set(MODEL_POOL.flatMap((m) => (m.routes.opper ? [m.routes.opper] : [])))
const CANONICAL_LISTED: ReadonlySet<string> = new Set(MODEL_POOL.flatMap((m) => (m.routes.endpoint ? [m.routes.endpoint] : [])))

/** The company endpoint as Settings → AI reads it (GET /models through slots.ts companyEndpointModels). */
const endpoint = (baseUrl: string, listed: ReadonlySet<string>): EndpointModels => async () => ({ baseUrl, listed })
const opperKey = endpoint('https://api.opper.ai/v3/compat', OPPER_LISTED)
const gatewayKey = endpoint('https://gateway.example/v1', CANONICAL_LISTED)
const noEndpoint: EndpointModels = async () => null
const neverAsked: EndpointModels = async () => {
  throw new Error('eigenInference must not read the company endpoint')
}

describe('Settings → AI service', () => {
  it('shows the switch, the four slots with the pool as options and the fixed embedding model', async () => {
    const view = await readCompanyAiView(memoryStore({ embeddingModel: 'qwen/qwen3-embedding-8b' }), neverAsked)
    expect(view.useEigenInference).toBe(true)
    expect(view.eigenInferenceAvailable).toBe(false)
    expect(view.slots.map((s) => s.slot)).toEqual(['chat', 'stt', 'tts', 'decision'])
    // eigenInference is Opper only (owner 2026-12-16): never OpenRouter, even before the hosting connects it.
    expect(view.slots.find((s) => s.slot === 'decision')).toMatchObject({ model: 'ovhcloud/clef-flash', pick: null })
    expect(view.slots.find((s) => s.slot === 'chat')!.options.map((o) => o.id)).toContain('qwen/qwen3.8-flash')
    expect(view.embeddingModel).toBe('qwen/qwen3-embedding-8b')
    expect(view.provider).toBe('opper')
    expect(view.slots.every((s) => s.available)).toBe(true)
  })

  const OPPER = {
    PLATFORM_LLM_BASE_URL: 'https://api.opper.ai/v3/compat',
    PLATFORM_LLM_API_KEY: 'sk',
    PLATFORM_LLM_MODEL_CHAT: '~deepseek/deepseek-flash-latest',
    PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
    PLATFORM_LLM_PROVIDER: 'opper',
  }
  async function onOpper<T>(fn: () => Promise<T>): Promise<T> {
    Object.assign(mockEnv, OPPER)
    try {
      return await fn()
    } finally {
      for (const k of Object.keys(OPPER)) delete mockEnv[k]
    }
  }

  it("on Opper: only the models Opper serves are offered, Opper's picks where the company chose none", async () => {
    const view = await onOpper(() => readCompanyAiView(memoryStore(), neverAsked))
    expect(view.provider).toBe('opper')
    const slot = (name: string) => view.slots.find((s) => s.slot === name)!
    expect(slot('stt')).toMatchObject({ model: 'mistral/voxtral-mini-transcribe-3-0', pick: null, available: true })
    expect(slot('stt').options.map((o) => o.id)).toEqual(['mistral/voxtral-mini-transcribe-3-0'])
    expect(slot('tts').options.map((o) => o.id)).toEqual(['mistral/voxtral-mini-tts-3-0'])
    expect(slot('decision')).toMatchObject({ model: 'ovhcloud/clef-flash', options: [{ id: 'ovhcloud/clef-flash', recommended: true }] })
    expect(slot('chat').options.map((o) => o.id)).toContain('qwen/qwen3.8-flash')
  })

  it('on eigenInference the stored picks are not shown: the slots run on our choice', async () => {
    const store = memoryStore({ picks: { chat: 'qwen/qwen3.8-flash', stt: 'mistral/voxtral-mini-transcribe-3-0', tts: null, decision: null } })
    const view = await onOpper(() => readCompanyAiView(store, neverAsked))
    expect(view.slots.find((s) => s.slot === 'stt')).toMatchObject({ model: 'mistral/voxtral-mini-transcribe-3-0', available: true })
    expect(view.slots.find((s) => s.slot === 'chat')).toMatchObject({ model: '~deepseek/deepseek-flash-latest' })
  })

  it("picks are for the company's own key: checked against what its endpoint lists, whatever eigenInference runs on", async () => {
    const store = memoryStore()
    await onOpper(async () => {
      await setCompanySlotModel('decision', 'ovhcloud/clef-flash', 'o', store, opperKey)
      await expect(setCompanySlotModel('decision', 'ovhcloud/clef-flash', 'o', store, gatewayKey)).rejects.toThrow(
        '"ovhcloud/clef-flash" is not listed by your endpoint (gateway.example) for the decision slot. It lists none of the models we run on for the decision slot.',
      )
      await expect(setCompanySlotModel('chat', 'qwen/qwen3.8-flash', 'o', store, endpoint('https://x.example/v1', new Set(['mistral/deepseek-v4-1-flash-1017'])))).rejects.toThrow(
        /not listed by your endpoint \(x\.example\).*Choose one of: ~deepseek\/deepseek-flash-latest\./,
      )
    })
    expect(store.state.picks.decision).toBe('ovhcloud/clef-flash')
    expect(store.state.picks.chat).toBeNull()
  })

  it('a pick needs a saved endpoint first (the options are what it lists)', async () => {
    const store = memoryStore({ useEigenInference: false })
    await expect(setCompanySlotModel('chat', 'qwen/qwen3.8-flash', 'o', store, noEndpoint)).rejects.toThrow(/Save your endpoint and key/)
    expect(store.state.picks.chat).toBeNull()
  })

  it('on its own key the company picks from the pool models its endpoint lists, the endpoint named by its host', async () => {
    const view = await onOpper(() => readCompanyAiView(memoryStore({ useEigenInference: false }), gatewayKey))
    expect(view).toMatchObject({ provider: 'endpoint', providerLabel: 'gateway.example', endpointError: null })
    const slot = (name: string) => view.slots.find((s) => s.slot === name)!
    expect(slot('chat')).toMatchObject({ model: '~deepseek/deepseek-flash-latest', available: true })
    expect(slot('chat').options.map((o) => o.id)).toEqual(['~deepseek/deepseek-flash-latest', 'openai/gpt-5-mini', 'qwen/qwen3.8-flash', 'mistralai/mistral-large-4-0'])
    expect(slot('chat').options[0]).toMatchObject({ recommended: true })
    // nothing listed for decisions: Opper's model is named and shown unavailable (its calls fail)
    expect(slot('decision')).toMatchObject({ model: 'ovhcloud/clef-flash', options: [], available: false })

    const onOpperKey = await readCompanyAiView(memoryStore({ useEigenInference: false }), opperKey)
    expect(onOpperKey.providerLabel).toBe('api.opper.ai')
    expect(onOpperKey.slots.find((s) => s.slot === 'decision')).toMatchObject({ model: 'ovhcloud/clef-flash', available: true, options: [{ id: 'ovhcloud/clef-flash', recommended: true }] })
  })

  it("on its own key a pick the endpoint does not list shows unavailable", async () => {
    const store = memoryStore({ useEigenInference: false, picks: { chat: 'qwen/qwen3.8-flash', stt: null, tts: null, decision: null } })
    const view = await readCompanyAiView(store, endpoint('https://x.example/v1', new Set(['mistral/deepseek-v4-1-flash-1017'])))
    expect(view.slots.find((s) => s.slot === 'chat')).toMatchObject({ model: 'qwen/qwen3.8-flash', pick: 'qwen/qwen3.8-flash', available: false })
  })

  it('on its own key with no endpoint saved there is nothing to choose yet', async () => {
    const view = await readCompanyAiView(memoryStore({ useEigenInference: false }), noEndpoint)
    expect(view).toMatchObject({ provider: 'endpoint', slots: [], endpointError: null })
  })

  it("on its own key an endpoint whose model list cannot be read is shown as such: every slot unavailable", async () => {
    const broken: EndpointModels = async () => {
      throw new LlmNotConfiguredError('The company endpoint answered 503 to https://x.example/v1/models, so its models are unknown.')
    }
    const view = await readCompanyAiView(memoryStore({ useEigenInference: false }), broken)
    expect(view.endpointError).toMatch(/answered 503/)
    expect(view.slots.map((s) => s.slot)).toEqual(['chat', 'stt', 'tts', 'decision'])
    expect(view.slots.every((s) => !s.available && s.options.length === 0)).toBe(true)
    // anything else is a bug and stays one
    const bug: EndpointModels = async () => {
      throw new Error('boom')
    }
    await expect(readCompanyAiView(memoryStore({ useEigenInference: false }), bug)).rejects.toThrow('boom')
  })

  it('eigenInference is available once the hosting set PLATFORM_LLM_*', async () => {
    Object.assign(mockEnv, {
      PLATFORM_LLM_BASE_URL: 'https://ai.example.test/api/v1',
      PLATFORM_LLM_API_KEY: 'sk',
      PLATFORM_LLM_MODEL_CHAT: 'qwen/qwen3.8-flash',
      PLATFORM_LLM_MODEL_EMBEDDING: 'qwen/qwen3-embedding-8b',
      PLATFORM_LLM_PROVIDER: 'opper',
    })
    try {
      expect((await readCompanyAiView(memoryStore(), neverAsked)).eigenInferenceAvailable).toBe(true)
    } finally {
      for (const k of Object.keys(mockEnv)) if (k.startsWith('PLATFORM_LLM_')) delete mockEnv[k]
    }
  })

  it('sets the switch and a slot to a pool model', async () => {
    const store = memoryStore()
    await setCompanyUseEigenInference(false, 'owner-1', store)
    await setCompanySlotModel('chat', 'qwen/qwen3.8-flash', 'owner-1', store, opperKey)
    expect(store.state).toMatchObject({ useEigenInference: false, picks: { chat: 'qwen/qwen3.8-flash' } })
  })

  it('refuses a model outside the pool and the embedding slot, naming the choices', async () => {
    const store = memoryStore()
    await expect(setCompanySlotModel('chat', 'vendor/x', 'o', store, opperKey)).rejects.toBeInstanceOf(CompanyAiInputError)
    await expect(setCompanySlotModel('chat', 'vendor/x', 'o', store, opperKey)).rejects.toThrow(/Choose one of/)
    await expect(setCompanySlotModel('embedding', 'qwen/qwen3-embedding-8b', 'o', store, opperKey)).rejects.toThrow(
      /fixed per install/,
    )
    expect(store.state.picks.chat).toBeNull()
  })
})
