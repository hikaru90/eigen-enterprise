/**
 * The curated model pool (plan/phase-company-brain.md §6, CB1): every model eigenInference may call,
 * by role slot; the gateway refuses anything else there, and the pool grows only by a commit that
 * names the date the model was vetted. On its own key a company fills every slot with any model of its
 * provider (owner, 2026-12-22); there the pool only says which ones we know work and their traits.
 *
 * A pool id is the model's canonical name (`vendor/model`). Each
 * entry declares which providers serve it and under which id ({@link PoolModel.routes}), and
 * each provider recommends exactly one model per slot. A stored pick of a pool model is its pool id; the
 * provider's id is only what goes on the wire ({@link providerRoute}).
 *
 * - `endpoint`: the canonical ids, for the chat and embedding models: a company's own endpoint (a
 *   gateway or any provider it chose, US ones included: its key, its choice; owner, 2026-12-22)
 *   that lists them.
 * - `opper`: eigenInference on Opper (owner, 2026-11-27): every route is an EU route.
 *
 * eigenInference stores and processes nothing in the US (owner, 2026-12-16): a model without an EU
 * route has no `opper` route and runs on a company's own key only. Speech, voice and decisions only
 * have Opper routes.
 *
 * The company's own endpoint routes by whichever of a model's route ids the endpoint lists
 * (`GET /models`, endpoint-models.ts; {@link endpointRouteFor}).
 */

import type { AiReasoningLevel } from '$lib/ai-usage/tasks'

/** The providers that route by the pool (the namespaces a pool entry can name a route in). */
export const POOL_PROVIDERS = ['endpoint', 'opper'] as const
export type PoolProvider = (typeof POOL_PROVIDERS)[number]

const PROVIDER_LABEL: Record<PoolProvider, string> = { endpoint: 'your own endpoint', opper: 'Opper' }

/** chat = the LLM that writes; stt/tts = speech; decision = the decision model (closed-set answers, CB2); embedding = vectors. */
export const MODEL_SLOTS = ['chat', 'stt', 'tts', 'decision', 'embedding'] as const
export type ModelSlot = (typeof MODEL_SLOTS)[number]

/** The slots a company picks from a dropdown. Embedding is fixed per install (changing it means re-indexing). */
export const CHOOSABLE_SLOTS = ['chat', 'stt', 'tts', 'decision'] as const satisfies readonly ModelSlot[]
export type ChoosableSlot = (typeof CHOOSABLE_SLOTS)[number]

export type PoolModel = {
  id: string
  slot: ModelSlot
  /** ISO date the model was vetted for this slot. */
  vettedOn: string
  /** Why it is in the pool, in a line. */
  note: string
  /** The id each provider that serves the model routes it by; a provider not named does not serve it. */
  routes: Partial<Record<PoolProvider, string>>
  /**
   * Opper's id for a model eigenInference does not run: only a company's own Opper key reaches it
   * ({@link endpointRouteFor}). Never set beside an `opper` route.
   */
  ownKeyOpperRoute?: string
  /**
   * Kept only for installs already pinned to it (their vectors were made with it): never a pick,
   * never offered, never a first pin (owner 2026-12-17: text-embedding-3-small only in very few cases).
   */
  pinnedOnly?: true
  /** The providers whose pick for the slot this is (what a company runs on until it chooses). Exactly one per slot per provider. */
  recommendedOn?: readonly PoolProvider[]
  /** False when the upstream model rejects custom `temperature` values (e.g. OpenAI GPT-5 reasoning family). */
  supportsTemperature?: false
  /** Maximum number of tool declarations the upstream model accepts per request (e.g. OpenAI's 128-tool cap). */
  maxTools?: number
  /** Chat models only: reads images and PDFs sent as content parts (llm-client ChatAttachment). */
  readsImages?: true
  /** Reads images but no PDF files: the gateway sends a PDF as one image per page (llm-client). */
  pdfAsPageImages?: true
  /**
   * Chat models only: the providers on which this is THE model that reads images when the
   * company's chat model does not (vision.ts). Exactly one per provider (pinned by the spec).
   */
  visionPickOn?: readonly PoolProvider[]
  /**
   * Chat models that think before they write (reasoning tokens): the tokens the thinking may
   * spend. Providers count reasoning against `max_tokens`, so the gateway sends this on top of
   * the caller's text budget ({@link chatOutputBudget}); without it a long think used the whole
   * budget and the turn ended on finish_reason "length" with no text (wish e7ac122f).
   */
  reasoningBudget?: number
  /**
   * Thinking chat models only: the providers on which the model takes a reasoning effort, so a
   * task's `none` / `low` (ai-usage/tasks.ts) goes on the wire ({@link chatReasoning}). Listed
   * only once the provider's field is verified for this model; elsewhere the model thinks at its
   * default and keeps its whole {@link reasoningBudget}.
   */
  reasoningEffortOn?: readonly PoolProvider[]
  /** Text to speech: 'model-default' = send no voice (the model speaks in its own; the app's voice setting names another model's voices). */
  ttsVoice?: 'model-default'
}

export const MODEL_POOL: readonly PoolModel[] = [
  {
    id: '~deepseek/deepseek-flash-latest',
    slot: 'chat',
    routes: { endpoint: '~deepseek/deepseek-flash-latest', opper: 'mistral/deepseek-v4-1-flash-1017' },
    vettedOn: '2026-11-20',
    note: "DeepSeek's newest Flash: the chat model os.cerberusblue.com runs on (owner's pick); cheap, tool calls work. On Opper: DeepSeek V4.1 Flash served by Mistral (EU).",
    recommendedOn: ['endpoint', 'opper'],
    reasoningBudget: 24_576,
    // Opper: `reasoning_effort` "none" → 0 reasoning tokens, "low" → fewer (live, 2026-12-15).
    reasoningEffortOn: ['opper'],
  },
  {
    // Own key only: on eigenInference it ran on Microsoft Azure, which is out (owner, 2026-12-22).
    id: 'openai/gpt-5-mini',
    slot: 'chat',
    routes: { endpoint: 'openai/gpt-5-mini' },
    ownKeyOpperRoute: 'azure/gpt-5-mini',
    vettedOn: '2026-11-20',
    note: "OpenAI's small GPT-5, on a company's own AI key; reads images and PDFs.",
    supportsTemperature: false,
    maxTools: 128,
    readsImages: true,
    reasoningBudget: 24_576,
  },
  // AI Co-workers (plan/phase-ai-coworkers.md §5): different model families, so co-workers in
  // different seats do not all think alike. Pinned ids (no moving `~…-latest` aliases). Vetted for
  // chat with tool calls.
  // Claude Sonnet 5.5 was removed 2026-11-26 (owner): one co-worker turn cost up to $1, 50–100×
  // a DeepSeek Flash turn. No Sonnet model is offered in any slot.
  // Gemini was removed 2026-12-07 (owner): nothing runs on Google. Mistral reads images and PDFs.
  {
    id: 'qwen/qwen3.8-flash',
    slot: 'chat',
    routes: { endpoint: 'qwen/qwen3.8-flash', opper: 'alibaba:eu/qwen3.8-flash' },
    vettedOn: '2026-11-23',
    note: 'Qwen family for co-workers: the cheap seat (about $0.15 / $0.47 per million tokens), tool calls on Alibaba endpoints.',
    reasoningBudget: 24_576,
  },
  {
    id: 'mistralai/mistral-large-4-0',
    slot: 'chat',
    routes: { endpoint: 'mistralai/mistral-large-4-0', opper: 'mistral:eu/mistral-large-4' },
    vettedOn: '2026-11-23',
    note: 'Mistral family for co-workers: a European model, tool calls on Mistral endpoints; reads images and PDFs.',
    readsImages: true,
    pdfAsPageImages: true,
    visionPickOn: ['endpoint', 'opper'],
  },
  // eigenInference on Opper (owner, 2026-11-27): speech on Mistral Voxtral and decisions on
  // clef-flash, all on EU routes; vetted live against Opper's API on that date.
  {
    id: 'mistral/voxtral-mini-transcribe-3-0',
    slot: 'stt',
    routes: { opper: 'mistral/voxtral-mini-transcribe-3-0' },
    vettedOn: '2026-11-27',
    note: 'Mistral Voxtral Mini Transcribe (EU): every transcript on Opper; checked on a German recording.',
    recommendedOn: ['opper'],
  },
  {
    id: 'mistral/voxtral-mini-tts-3-0',
    slot: 'tts',
    routes: { opper: 'mistral/voxtral-mini-tts-3-0' },
    vettedOn: '2026-11-27',
    note: "Mistral Voxtral Mini TTS (EU): the assistant's voice on Opper, in the model's default voice.",
    recommendedOn: ['opper'],
    ttsVoice: 'model-default',
  },
  {
    id: 'ovhcloud/clef-flash',
    slot: 'decision',
    routes: { opper: 'ovhcloud/clef-flash' },
    vettedOn: '2026-11-27',
    note: "clef-flash on OVHcloud (FR): the closed-set decision model (choice, probabilities, confidence).",
    recommendedOn: ['opper'],
  },
  {
    id: 'qwen/qwen3-embedding-8b',
    slot: 'embedding',
    routes: { endpoint: 'qwen/qwen3-embedding-8b', opper: 'ovhcloud/Qwen3-Embedding-8B' },
    vettedOn: '2026-11-17',
    note: 'Hosted companies embed with it (owner); Matryoshka, shortened to 1536 dimensions. On Opper: OVHcloud (FR), 1536 dimensions, the same model (vetted 2026-11-27).',
    recommendedOn: ['endpoint', 'opper'],
  },
  {
    // US only (Opper lists it in the US, checked 2026-12-17): no Opper route, so eigenInference never
    // calls it; only an install whose vectors were made with it keeps it, on its own key.
    id: 'openai/text-embedding-3-small',
    slot: 'embedding',
    routes: { endpoint: 'openai/text-embedding-3-small' },
    vettedOn: '2026-11-20',
    note: '1536 dimensions natively; only for installs whose vectors were made with it (own key). Never picked for a new install.',
    pinnedOnly: true,
  },
]

/** A model id that is not in the pool for the slot it was asked for. */
export class ModelNotInPoolError extends Error {
  readonly slot: ModelSlot
  readonly model: string

  constructor(slot: ModelSlot, model: string) {
    super(
      `"${model}" is not in the model pool for the ${slot} slot. A slot only holds a model we vetted: ${MODEL_POOL.filter(
        (m) => m.slot === slot,
      )
        .map((m) => m.id)
        .join(', ')}.`,
    )
    this.name = 'ModelNotInPoolError'
    this.slot = slot
    this.model = model
  }
}

/** A pool model the company's provider does not serve: never swapped for another, the owner picks. */
export class ModelNotServedError extends Error {
  readonly slot: ModelSlot
  readonly model: string
  readonly provider: PoolProvider

  constructor(slot: ModelSlot, model: string, provider: PoolProvider) {
    const others = poolFor(slot, provider).map((m) => m.id)
    const how =
      slot === 'embedding'
        ? 'The embedding model is fixed per install: this install cannot run on it here.'
        : `An owner or admin picks another model in Settings → AI (${others.join(', ')}).`
    super(`"${model}" is not available on ${PROVIDER_LABEL[provider]} for the ${slot} slot. ${how}`)
    this.name = 'ModelNotServedError'
    this.slot = slot
    this.model = model
    this.provider = provider
  }
}

export function isPoolProvider(value: string): value is PoolProvider {
  return (POOL_PROVIDERS as readonly string[]).includes(value)
}

export function poolProviderLabel(provider: PoolProvider): string {
  return PROVIDER_LABEL[provider]
}

export function isModelSlot(value: string): value is ModelSlot {
  return (MODEL_SLOTS as readonly string[]).includes(value)
}

export function isChoosableSlot(value: string): value is ChoosableSlot {
  return (CHOOSABLE_SLOTS as readonly string[]).includes(value)
}

/** The models a provider serves for one slot, its recommendation first. */
export function poolFor(slot: ModelSlot, provider: PoolProvider): PoolModel[] {
  return MODEL_POOL.filter((m) => m.slot === slot && !m.pinnedOnly && m.routes[provider] !== undefined).sort(
    (a, b) => Number(Boolean(b.recommendedOn?.includes(provider))) - Number(Boolean(a.recommendedOn?.includes(provider))),
  )
}

/**
 * On the company's own endpoint: the namespace and id a pool model runs under — the first of its
 * route ids (in {@link POOL_PROVIDERS} order) that the endpoint lists, matched exactly. null when
 * the endpoint lists none of them. Throws ModelNotInPoolError outside the pool.
 */
export function endpointRouteFor(
  slot: ModelSlot,
  model: string,
  listed: ReadonlySet<string>,
): { provider: PoolProvider; route: string } | null {
  const entry = MODEL_POOL.find((m) => m.slot === slot && m.id === model)
  if (!entry) throw new ModelNotInPoolError(slot, model)
  for (const provider of POOL_PROVIDERS) {
    const route = entry.routes[provider]
    if (route !== undefined && listed.has(route)) return { provider, route }
  }
  const own = entry.ownKeyOpperRoute
  if (own !== undefined && listed.has(own)) return { provider: 'opper', route: own }
  return null
}

/**
 * The pool models the company's own endpoint lists for a slot (by any of their route ids),
 * a model some provider recommends first: the first entry is the endpoint's pick.
 */
export function endpointPool(slot: ModelSlot, listed: ReadonlySet<string>): PoolModel[] {
  return MODEL_POOL.filter((m) => m.slot === slot && !m.pinnedOnly && endpointRouteFor(slot, m.id, listed) !== null).sort(
    (a, b) => Number(Boolean(b.recommendedOn?.length)) - Number(Boolean(a.recommendedOn?.length)),
  )
}

/**
 * The chat models a company on its own key picks from, recommendation first. eigenInference has the
 * same recommendation and offers no pick (its co-workers always run on it).
 */
export function chatModels(): Array<{ id: string; note: string; recommended: boolean }> {
  return poolFor('chat', 'endpoint').map((m) => ({ id: m.id, note: m.note, recommended: Boolean(m.recommendedOn?.includes('endpoint')) }))
}

export function isPoolModel(slot: ModelSlot, model: string): boolean {
  return MODEL_POOL.some((m) => m.slot === slot && m.id === model)
}

/** Returns the model when it is in the pool for the slot; throws ModelNotInPoolError otherwise. */
export function assertPoolModel(slot: ModelSlot, model: string): string {
  if (!isPoolModel(slot, model)) throw new ModelNotInPoolError(slot, model)
  return model
}

export function isServedOn(slot: ModelSlot, model: string, provider: PoolProvider): boolean {
  return MODEL_POOL.some((m) => m.slot === slot && m.id === model && m.routes[provider] !== undefined)
}

/**
 * The id `provider` routes a pool model by (what a request sends). Throws ModelNotInPoolError
 * outside the pool, ModelNotServedError when the provider does not serve it.
 */
export function providerRoute(slot: ModelSlot, model: string, provider: PoolProvider): string {
  const entry = MODEL_POOL.find((m) => m.slot === slot && m.id === model)
  if (!entry) throw new ModelNotInPoolError(slot, model)
  const route = entry.routes[provider]
  if (route === undefined) throw new ModelNotServedError(slot, model, provider)
  return route
}

/** A provider's pick for a slot (the model it recommends). */
export function recommendedModel(slot: ModelSlot, provider: PoolProvider): string {
  const picks = MODEL_POOL.filter((m) => m.slot === slot && m.recommendedOn?.includes(provider))
  if (picks.length !== 1) {
    throw new Error(
      `The model pool must recommend exactly one model for the ${slot} slot on ${PROVIDER_LABEL[provider]} (found ${picks.length}).`,
    )
  }
  const pick = picks[0]!
  if (pick.routes[provider] === undefined) {
    throw new Error(`The model pool recommends ${pick.id} for the ${slot} slot on ${PROVIDER_LABEL[provider]}, which does not serve it.`)
  }
  return pick.id
}

/** Whether a model accepts a `temperature` parameter in chat completions (true unless declared false in the pool). */
export function modelSupportsTemperature(modelId: string): boolean {
  const entry = MODEL_POOL.find((m) => m.id === modelId)
  return entry?.supportsTemperature !== false
}

/** Maximum number of tools a model accepts per request, or null when the pool declares no cap. */
export function modelMaxTools(modelId: string): number | null {
  const entry = MODEL_POOL.find((m) => m.id === modelId)
  return entry?.maxTools ?? null
}

/** The thinking allowance a `low` effort gets on top of the text budget (capped at the model's own). */
export const LOW_REASONING_ALLOWANCE = 8_192

/**
 * The `max_tokens` a chat call sends: the caller's budget for the written answer plus the
 * thinking allowance for the reasoning level the call actually runs at ({@link chatReasoning}),
 * since reasoning tokens count against max_tokens: the model's whole
 * {@link PoolModel.reasoningBudget} at `model-default`, {@link LOW_REASONING_ALLOWANCE} at
 * `low`, nothing at `none`. Models outside the pool or without thinking: the text budget as is.
 */
export function chatOutputBudget(modelId: string, textTokens: number, applied: AiReasoningLevel): number {
  const budget = MODEL_POOL.find((m) => m.slot === 'chat' && m.id === modelId)?.reasoningBudget ?? 0
  if (applied === 'none') return textTokens
  if (applied === 'low') return textTokens + Math.min(LOW_REASONING_ALLOWANCE, budget)
  return textTokens + budget
}

/**
 * What a chat call sends for its task's reasoning level, and the level it then runs at.
 * Nothing is sent (the model thinks at its default) for `model-default`, a model outside the
 * pool (a company's own provider that does not route by it), a model that does not think, or a
 * provider the pool has not verified the field on ({@link PoolModel.reasoningEffortOn}).
 *
 * Wire fields per provider:
 * - Opper: top-level `reasoning_effort: "none" | "low"` (OpenAI-style; verified live on
 *   mistral/deepseek-v4-1-flash-1017, 2026-12-15 — `thinking` and `reasoning.enabled` did nothing).
 * - A company's own endpoint: none. There is no field every gateway takes, so the model thinks at
 *   its default and no entry lists `endpoint` in reasoningEffortOn.
 */
export function chatReasoning(
  poolModel: string | null,
  provider: PoolProvider | null,
  level: AiReasoningLevel,
): { applied: AiReasoningLevel; body: Record<string, unknown> } {
  const asIs = { applied: 'model-default' as const, body: {} }
  if (level === 'model-default' || poolModel === null || provider === null) return asIs
  const entry = MODEL_POOL.find((m) => m.slot === 'chat' && m.id === poolModel)
  if (!entry?.reasoningBudget || !entry.reasoningEffortOn?.includes(provider)) return asIs
  switch (provider) {
    case 'opper':
      return { applied: level, body: { reasoning_effort: level } }
    case 'endpoint':
      throw new Error(`The pool lists a reasoning effort for ${poolModel} on a company's own endpoint, which has no known field for it.`)
    default: {
      const unknown: never = provider
      throw new Error(`No reasoning effort field is known for the pool provider "${String(unknown)}".`)
    }
  }
}

/** Whether a PDF goes to this model as one image per page (it reads images, no PDF files). */
export function modelTakesPdfAsPageImages(modelId: string): boolean {
  return MODEL_POOL.find((m) => m.id === modelId)?.pdfAsPageImages === true
}

/** Whether a text-to-speech call sends the app's voice for this model (false: the model's default voice). */
export function ttsSendsVoice(modelId: string): boolean {
  return MODEL_POOL.find((m) => m.id === modelId)?.ttsVoice !== 'model-default'
}

/**
 * The pool chat model that reads an image or PDF for a company running `chatModel` on `provider`
 * (vision.ts): the chat model itself when it reads images and the provider serves it, else the
 * provider's vision pick. Never a model outside the pool or one the provider does not serve.
 */
export function visionModel(chatModel: string, provider: PoolProvider): string {
  const own = MODEL_POOL.find((m) => m.slot === 'chat' && m.id === chatModel)
  if (own?.readsImages && own.routes[provider] !== undefined) return own.id
  const picks = MODEL_POOL.filter((m) => m.slot === 'chat' && m.visionPickOn?.includes(provider))
  if (picks.length !== 1) {
    throw new Error(`The model pool must name exactly one vision pick on ${PROVIDER_LABEL[provider]} (found ${picks.length}).`)
  }
  const pick = picks[0]!
  if (!pick.readsImages || pick.routes[provider] === undefined) {
    throw new Error(`The model pool's vision pick ${pick.id} must read images and be served on ${PROVIDER_LABEL[provider]}.`)
  }
  return pick.id
}
