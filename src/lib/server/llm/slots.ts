import { resolveHarnessBillingUserId } from '$lib/server/auth/harness-billing'
import type { OwnModel } from '$lib/ai/own-models'
import { env } from '$lib/server/env/private-env'
import { resolveActiveProviderLlmConfig } from './byok-credentials'
import { companyAiStore, type CompanyAiSettings } from './company-ai'
import { companyOwnerId } from './company-provider'
import { LlmNotConfiguredError } from './errors'
import { endpointModelIds, endpointModels } from './endpoint-models'
import {
  endpointPool,
  endpointRouteFor,
  isPoolModel,
  providerRoute,
  recommendedModel,
  type ModelSlot,
  type PoolProvider,
} from './model-pool'
import { PLATFORM_AI_PROVIDER } from './platform-ai'
import { loadEigenInferenceConfig } from './platform-llm'
import { isByokBilling } from './preferences'
import { BYOK_ENDPOINT_PROVIDER, type LlmProviderKind, type ResolvedLlmConfig } from './types'

/**
 * Slot resolution (CB1): the one place a model call learns where it goes — endpoint, key and
 * model — for its role slot. It resolves for the COMPANY, never for the person who triggered the
 * call: a member's Memory ingest, the owner's chat and a background job all run on the same
 * company settings (`company_ai`, Settings → AI). That is what keeps a member from landing on a
 * path the company never set up (Ony, Contribute 19cf0d97: her ingest resolved her own, empty,
 * settings and ended in the platform's config).
 *
 * - **eigenInference on:** the hosting's endpoint and per-company key (`PLATFORM_LLM_*`).
 * - **eigenInference off (bring your own key):** the endpoint + key saved on the owner's account,
 *   for every slot (chat, embeddings, speech, voice, decisions).
 *
 * On its own key the company fills every slot with any model its provider serves (owner, 2026-12-22):
 * a pick outside the pool goes out exactly as chosen. Otherwise the model is the slot's pick from the pool (`model-pool.ts`), or the recommendation of the
 * provider that serves the pool here ({@link SlotTarget.pool}): eigenInference's provider (Opper),
 * or on the company's own endpoint whichever route id of the model the endpoint lists
 * (`GET /models`, endpoint-models.ts; keys are interchangeable, every endpoint speaks OpenAI v1).
 * A pick that is not served there fails loud: never swapped for another.
 * The embedding model is fixed per install: pinned on its first resolution, never changed after.
 */

export type SlotSource = 'eigeninference' | 'byok'

export type SlotTarget = {
  slot: ModelSlot
  source: SlotSource
  /** Endpoint + key (and, for a provider outside the pool's namespace, its own saved models). */
  config: ResolvedLlmConfig
  /**
   * The pool model the call sends. null only for an onboarding provider outside the pool's
   * namespace (saved under an id of its own): its chat and embeddings route by its own
   * saved model.
   */
  model: string | null
  /** Who routes by the pool here (null exactly when model is null). */
  pool: PoolProvider | null
  /** The id the request sends for `model`: the pool provider's route (Opper's EU id, or the canonical id on an own endpoint). */
  route: string | null
  /** The company's own endpoint only: the model ids it lists (`GET /models`), which per-call models route by. */
  listed?: ReadonlySet<string>
  /** Text to speech on the company's own key: the voice it chose. */
  voice?: string | null
  /** Embeddings while the install has no fixed model yet: fixes this one, called once it made a vector. */
  pin?: () => Promise<void>
}

/** Providers that route by the pool's model ids. */
const POOL_NAMESPACE: ReadonlySet<LlmProviderKind> = new Set([PLATFORM_AI_PROVIDER, BYOK_ENDPOINT_PROVIDER])

/** Slots only a pool endpoint serves (audio, the decision model). */
const POOL_ONLY_SLOTS: ReadonlySet<ModelSlot> = new Set(['stt', 'tts', 'decision'])

export function routesByPoolModel(provider: LlmProviderKind): boolean {
  return POOL_NAMESPACE.has(provider)
}

/** eigenInference's pool provider (PLATFORM_LLM_PROVIDER). */
function eigenInferencePool(config: ResolvedLlmConfig): PoolProvider {
  if (!config.eigenInferenceProvider) {
    throw new Error('The eigenInference config names no provider (platform-llm.ts must set eigenInferenceProvider).')
  }
  return config.eigenInferenceProvider
}

const SLOT_LABEL: Record<ModelSlot, string> = {
  chat: 'chat',
  stt: 'speech to text',
  tts: 'text to speech',
  decision: 'decisions',
  embedding: 'embeddings',
}

/** The company endpoint's model for a slot nobody chose one for: the first pool model it lists, else LlmNotConfiguredError. */
export function endpointPick(slot: ModelSlot, listed: ReadonlySet<string>): string {
  const first = endpointPool(slot, listed)[0]
  if (!first) {
    throw new LlmNotConfiguredError(
      `No model is chosen for ${SLOT_LABEL[slot]}. An owner or admin chooses one of your provider's models in Settings → AI provider.`,
    )
  }
  return first.id
}

/**
 * The namespace and id a model runs under on the company endpoint. A model outside the pool is the
 * company's own choice and goes out as chosen; a pool model needs one of its ids listed, else LlmNotConfiguredError.
 */
export function endpointRoute(slot: ModelSlot, model: string, listed: ReadonlySet<string>): { provider: PoolProvider; route: string } {
  if (!isPoolModel(slot, model)) return { provider: 'endpoint', route: model }
  const hit = endpointRouteFor(slot, model, listed)
  if (hit) return hit
  const how =
    slot === 'embedding'
      ? 'The embedding model is fixed per install: this install cannot embed on this endpoint.'
      : 'An owner or admin chooses another model in Settings → AI provider.'
  throw new LlmNotConfiguredError(`Your endpoint does not list "${model}" for ${SLOT_LABEL[slot]}. ${how}`)
}

/**
 * The id to send for a per-call chat model (a co-worker's own model) on this target's provider.
 * On the company's own key any model of its provider; on eigenInference a pool model it serves, else
 * ModelNotInPoolError / ModelNotServedError.
 */
export function slotRoute(target: SlotTarget, model: string): string {
  if (target.listed) return endpointRoute(target.slot, model, target.listed).route
  if (!target.pool) throw new LlmNotConfiguredError(`The ${target.slot} slot on ${target.config.provider} does not route by the model pool.`)
  return providerRoute(target.slot, model, target.pool)
}

export type SlotDeps = {
  readCompanyAi: () => Promise<CompanyAiSettings>
  pinEmbeddingModel: (model: string) => Promise<string>
  /** The eigenInference credential (one key for every slot), or throws LlmNotConfiguredError. */
  eigenInference: () => Promise<ResolvedLlmConfig>
  companyOwnerId: () => Promise<string | null>
  /** The account's active bring-your-own-key config (the endpoint, unless onboarding saved another). */
  byokActive: (accountId: string) => Promise<ResolvedLlmConfig>
  /** Benchmark/eval harness tenants run on their operator's account and billing mode. */
  harnessAccount: (callerId: string | null) => string | undefined
  harnessUsesOwnKey: (accountId: string) => Promise<boolean>
  /** The model ids the company's own endpoint lists (`GET {baseUrl}/models`, cached; endpoint-models.ts). */
  endpointModels: (config: ResolvedLlmConfig) => Promise<ReadonlySet<string>>
  /** The same list with what it says about each model (Settings → AI). */
  endpointModelList?: (config: ResolvedLlmConfig) => Promise<OwnModel[]>
}

export const liveSlotDeps: SlotDeps = {
  readCompanyAi: () => companyAiStore().read(),
  pinEmbeddingModel: (model) => companyAiStore().pinEmbeddingModel(model),
  eigenInference: async () => loadEigenInferenceConfig(),
  companyOwnerId: () => companyOwnerId(),
  byokActive: (accountId) => resolveActiveProviderLlmConfig(accountId),
  harnessAccount: (callerId) => (callerId ? resolveHarnessBillingUserId(callerId) : undefined),
  harnessUsesOwnKey: (accountId) => isByokBilling(accountId),
  endpointModels: (config) => endpointModelIds(config),
  endpointModelList: (config) => endpointModels(config),
}

/** Where the company's calls go right now: eigenInference or its own key (the Settings → AI switch). */
export async function companySlotSource(callerId: string | null, deps: SlotDeps = liveSlotDeps): Promise<SlotSource> {
  const harness = deps.harnessAccount(callerId)
  if (harness) return (await deps.harnessUsesOwnKey(harness)) ? 'byok' : 'eigeninference'
  return (await deps.readCompanyAi()).useEigenInference ? 'eigeninference' : 'byok'
}

async function byokAccount(callerId: string | null, deps: SlotDeps): Promise<string> {
  const harness = deps.harnessAccount(callerId)
  if (harness) return harness
  const owner = await deps.companyOwnerId()
  if (!owner) {
    throw new LlmNotConfiguredError(
      'The company has no owner yet, so it has no key of its own. Turn on "Use eigenInference" or let the owner add a key under Settings → AI → Advanced.',
    )
  }
  return owner
}

async function slotConfig(
  source: SlotSource,
  callerId: string | null,
  deps: SlotDeps,
): Promise<ResolvedLlmConfig> {
  if (source === 'eigeninference') return deps.eigenInference()
  return deps.byokActive(await byokAccount(callerId, deps))
}

/**
 * The install's embedding model: the pinned one, else what it embeds with today or the provider's
 * pick, which the first vector made with it pins (`pin`; a failed call pins nothing, so a company
 * without a working AI yet can still choose, owner 2026-12-22).
 * `served` throws when the provider does not serve a model.
 */
async function embeddingModel(
  settings: CompanyAiSettings,
  config: ResolvedLlmConfig,
  own: boolean,
  served: (model: string) => void,
  pick: () => string,
  deps: SlotDeps,
): Promise<{ model: string; pin?: () => Promise<void> }> {
  if (settings.embeddingModel) {
    if (!own && !isPoolModel('embedding', settings.embeddingModel)) {
      // Pinned on the company's own key to a model eigenInference does not run. Its vectors can only move to the pool's model by embedding every row again;
      // re-pinning alone would compare new vectors with the old model's. Never called again here.
      throw new LlmNotConfiguredError(
        `This install's vectors were made with "${settings.embeddingModel}", which eigenInference does not run. Its vectors must be embedded again with ${recommendedModel('embedding', 'opper')} before embeddings work; this release cannot do that yet. Until then the company stays on its own key.`,
      )
    }
    return { model: settings.embeddingModel }
  }
  // First resolution on this install: keep whatever its vectors were made with until now
  // (the hosting's provisioned model, the key's saved model, the server's env), so no
  // existing vector changes meaning.
  // A model this provider does not serve is never pinned (ModelNotServedError): the install's
  // vectors would be made with a model it cannot call.
  // A pinnedOnly model (text-embedding-3-small) is pinned here only when the install's saved key
  // or env already embeds with it; pick() never returns one.
  const current = config.modelEmbedding?.trim() || env.LLM_MODEL_EMBEDDING?.trim() || pick()
  served(current)
  const pin = async () => {
    const pinned = await deps.pinEmbeddingModel(current)
    if (pinned !== current) {
      throw new LlmNotConfiguredError(`The embedding model was just fixed to "${pinned}"; a vector made with "${current}" cannot be stored next to it.`)
    }
  }
  return { model: current, pin }
}

/**
 * The (endpoint, key, model) a call for `slot` uses, for the company. `callerId` is the person
 * or principal the call is attributed to; it only matters for benchmark/eval harness tenants,
 * which run on their operator's account. Throws LlmNotConfiguredError when the company's
 * source has no credential or a slot has no model.
 */
// eigenInference runs on the models we choose for it (the pool's picks for its provider); the
// company's own picks (Settings → AI, shown only on its own key) apply only to its own key.
export async function resolveSlot(
  slot: ModelSlot,
  callerId: string | null,
  deps: SlotDeps = liveSlotDeps,
): Promise<SlotTarget> {
  const settings = await deps.readCompanyAi()
  const source = await companySlotSource(callerId, deps)
  const config = await slotConfig(source, callerId, deps)

  if (!routesByPoolModel(config.provider)) {
    if (POOL_ONLY_SLOTS.has(slot)) {
      throw new LlmNotConfiguredError(
        `The ${slot} slot runs on the company's endpoint; ${config.provider} is not one. Save an endpoint and key under Settings → AI provider → Advanced.`,
      )
    }
    return { slot, source, config, model: null, pool: null, route: null }
  }

  if (config.provider === BYOK_ENDPOINT_PROVIDER) {
    const listed = await deps.endpointModels(config)
    const { model, pin } =
      slot === 'embedding'
        ? await embeddingModel(settings, config, true, (m) => void endpointRoute('embedding', m, listed), () => endpointPick('embedding', listed), deps)
        : { model: settings.picks[slot] ?? endpointPick(slot, listed), pin: undefined }
    const { provider, route } = endpointRoute(slot, model, listed)
    return { slot, source, config, model, pool: provider, route, listed, ...(pin ? { pin } : {}), ...(slot === 'tts' ? { voice: settings.ttsVoice ?? null } : {}) }
  }

  // eigenInference: our picks for its provider (the company's own picks are for its own key).
  const pool = eigenInferencePool(config)
  const { model, pin } =
    slot === 'embedding'
      ? await embeddingModel(settings, config, false, (m) => void providerRoute('embedding', m, pool), () => recommendedModel('embedding', pool), deps)
      : { model: recommendedModel(slot, pool), pin: undefined }
  return { slot, source, config, model, pool, route: providerRoute(slot, model, pool), ...(pin ? { pin } : {}) }
}

/**
 * The company's own endpoint and the model ids it lists (Settings → AI offers them),
 * or null when its own key is not an endpoint (none saved, or an onboarding provider outside the
 * pool, which routes by its own model names). Fails loud when the list cannot be read.
 */
export async function companyEndpointModels(
  callerId: string | null,
  deps: SlotDeps = liveSlotDeps,
): Promise<{ baseUrl: string; listed: ReadonlySet<string>; models?: OwnModel[] } | null> {
  const config = await companyEndpoint(callerId, deps)
  if (!config) return null
  return { baseUrl: config.baseUrl, listed: await deps.endpointModels(config), models: await deps.endpointModelList?.(config) }
}

/** The company's own endpoint with its key, or null when it has none. */
export async function companyEndpoint(callerId: string | null, deps: SlotDeps = liveSlotDeps): Promise<ResolvedLlmConfig | null> {
  let config: ResolvedLlmConfig
  try {
    config = await deps.byokActive(await byokAccount(callerId, deps))
  } catch (err) {
    if (err instanceof LlmNotConfiguredError) return null
    throw err
  }
  return config.provider === BYOK_ENDPOINT_PROVIDER ? config : null
}
