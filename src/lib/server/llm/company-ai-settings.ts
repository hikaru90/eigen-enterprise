import { modelsForSlot, OWN_MODEL_SLOTS, type OwnModel } from '$lib/ai/own-models'
import { env } from '$lib/server/env/private-env'
import { companyAiStore, type CompanyAiStore } from './company-ai'
import { endpointModels as listEndpointModels } from './endpoint-models'
import { LlmNotConfiguredError } from './errors'
import { fitEmbeddingResponse } from './matryoshka'
import {
  CHOOSABLE_SLOTS,
  endpointPool,
  endpointRouteFor,
  isChoosableSlot,
  isPoolModel,
  assertPoolModel,
  MODEL_POOL,
  ModelNotInPoolError,
  ttsSendsVoice,
  poolFor,
  poolProviderLabel,
  recommendedModel,
  type PoolProvider,
  type ChoosableSlot,
  type ModelSlot,
} from './model-pool'
import { readPlatformAiConfig, type PlatformAiProviderName } from './platform-ai'
import { postModelRequest } from './own-endpoint'
import { saveProviderConfig } from './save-provider-config'
import { companyEndpoint, companyEndpointModels, endpointRoute } from './slots'
import { BYOK_ENDPOINT_PROVIDER } from './types'

/**
 * Settings → AI (CB1), one service behind the page and the agent's settings.update: the
 * "Use eigenInference" switch, the four choosable slots (a pool model, or the provider's pick) and
 * the install's fixed embedding model. The UI and the registry are both clients of this.
 *
 * The models offered are the ones the company's models come from: eigenInference's provider
 * (Opper) while the switch is on. On its own key the company fills every slot with any model of its
 * provider (owner, 2026-12-22): `options` are the pool models it lists, `ownModels` everything it lists
 * (`GET /models`, endpoint-models.ts), and an id it does not list may be typed.
 */

export type SlotChoice = {
  slot: ChoosableSlot
  /** What the company runs on for this slot now; empty on its own key while nobody chose one. */
  model: string
  /** null = the provider's pick (the company never chose). */
  pick: string | null
  /** The models the provider serves for the slot, its recommendation first. */
  options: Array<{ id: string; note: string; recommended: boolean }>
  /** False when the slot has no model, or a pool model the provider does not serve: its calls fail until an owner or admin picks another. */
  available: boolean
}

export type CompanyAiView = {
  useEigenInference: boolean
  /** Who serves the company's models now: eigenInference's provider, or the company's own endpoint. */
  provider: PoolProvider | typeof BYOK_ENDPOINT_PROVIDER
  /** The provider's name; the endpoint's host on the company's own key. */
  providerLabel: string
  /** This server has the hosting's eigenInference credential (PLATFORM_LLM_*). */
  eigenInferenceAvailable: boolean
  /** Empty on the own key until an endpoint is saved (nothing to choose from yet). */
  slots: SlotChoice[]
  /** Fixed per install; null until the first embedding pins it (then the pool's pick or what the install already used). */
  embeddingModel: string | null
  /** The own key only: why the endpoint's model list could not be read (every slot then shows unavailable). */
  endpointError: string | null
  /** The own key only: every model its provider lists, to choose from. */
  ownModels: OwnModel[]
  /** The own key only: the voice of its text-to-speech model; null = none chosen. */
  ttsVoice: string | null
}

/** eigenInference is Opper only (owner 2026-12-16): never OpenRouter, even before the hosting connects it. */
const EIGEN_INFERENCE_POOL: PoolProvider = 'opper' satisfies PlatformAiProviderName

/** The company endpoint's base URL and the model ids it lists, or null when no endpoint is saved. */
export type EndpointModels = () => Promise<{ baseUrl: string; listed: ReadonlySet<string>; models?: OwnModel[] } | null>

const liveEndpointModels: EndpointModels = () => companyEndpointModels(null)

/**
 * A provider's models as they are offered: one the pool knows goes by its pool id (so the gateway
 * knows its traits: thinking, images), everything else by the provider's own id.
 */
export function offeredModels(models: readonly OwnModel[]): OwnModel[] {
  const listed = new Set(models.map((m) => m.id))
  const pooled = new Map<string, OwnModel>()
  for (const entry of MODEL_POOL) {
    const hit = endpointRouteFor(entry.slot, entry.id, listed)
    if (hit) pooled.set(hit.route, { id: entry.id, kinds: [entry.slot], voices: ttsSendsVoice(entry.id) ? [] : null, chat: entry.slot === 'chat' })
  }
  return models.map((m) => pooled.get(m.id) ?? m)
}

function endpointLabel(baseUrl: string): string {
  return new URL(baseUrl).host
}

export async function readCompanyAiView(
  store: CompanyAiStore = companyAiStore(),
  endpointModels: EndpointModels = liveEndpointModels,
): Promise<CompanyAiView> {
  const settings = await store.read()
  const eigenInferenceAvailable = readPlatformAiConfig(env as Record<string, string | undefined>) !== null
  if (settings.useEigenInference) {
    const provider = EIGEN_INFERENCE_POOL
    return {
      useEigenInference: true,
      provider,
      providerLabel: poolProviderLabel(provider),
      eigenInferenceAvailable,
      // eigenInference runs on our choice; the company's picks are for its own key (slots.ts).
      slots: CHOOSABLE_SLOTS.map((slot) => ({
        slot,
        model: recommendedModel(slot, provider),
        pick: settings.picks[slot],
        options: poolFor(slot, provider).map((m) => ({ id: m.id, note: m.note, recommended: Boolean(m.recommendedOn?.includes(provider)) })),
        available: true,
      })),
      embeddingModel: settings.embeddingModel,
      endpointError: null,
      ownModels: [],
      ttsVoice: null,
    }
  }

  let endpoint: Awaited<ReturnType<EndpointModels>>
  try {
    endpoint = await endpointModels()
  } catch (err) {
    // Shown on the page (the place to fix the key), never read as "fine": every slot is unavailable.
    if (!(err instanceof LlmNotConfiguredError)) throw err
    return {
      useEigenInference: false,
      provider: BYOK_ENDPOINT_PROVIDER,
      providerLabel: BYOK_ENDPOINT_PROVIDER,
      eigenInferenceAvailable,
      slots: CHOOSABLE_SLOTS.map((slot) => ({
        slot,
        model: settings.picks[slot] ?? '',
        pick: settings.picks[slot],
        options: [],
        available: false,
      })),
      embeddingModel: settings.embeddingModel,
      endpointError: err.message,
      ownModels: [],
      ttsVoice: settings.ttsVoice ?? null,
    }
  }
  return {
    useEigenInference: false,
    provider: BYOK_ENDPOINT_PROVIDER,
    providerLabel: endpoint ? endpointLabel(endpoint.baseUrl) : BYOK_ENDPOINT_PROVIDER,
    eigenInferenceAvailable,
    slots: endpoint
      ? CHOOSABLE_SLOTS.map((slot) => {
          const options = endpointPool(slot, endpoint.listed)
          // No pick and none of the pool's listed: nobody chose a model yet (its calls fail, slots.ts).
          const model = settings.picks[slot] ?? options[0]?.id ?? ''
          return {
            slot,
            model,
            pick: settings.picks[slot],
            options: options.map((m, i) => ({ id: m.id, note: m.note, recommended: i === 0 })),
            available: model !== '' && (!isPoolModel(slot, model) || endpointRouteFor(slot, model, endpoint.listed) !== null),
          }
        })
      : [],
    embeddingModel: settings.embeddingModel,
    endpointError: null,
    ownModels: offeredModels(endpoint?.models ?? []),
    ttsVoice: settings.ttsVoice ?? null,
  }
}

export class CompanyAiInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CompanyAiInputError'
  }
}

export async function setCompanyUseEigenInference(
  on: boolean,
  actorUserId: string,
  store: CompanyAiStore = companyAiStore(),
): Promise<void> {
  await store.setUseEigenInference(on, actorUserId)
}

/** Sets a slot to any model of the company's own provider (owner, 2026-12-22: which one is the company's choice). */
export async function setCompanySlotModel(
  slot: string,
  model: string,
  actorUserId: string,
  store: CompanyAiStore = companyAiStore(),
  endpointModels: EndpointModels = liveEndpointModels,
): Promise<void> {
  if (slot === 'embedding') return setCompanyEmbeddingModel(model, store)
  if (!isChoosableSlot(slot)) {
    throw new CompanyAiInputError(`"${slot}" is not a slot you can choose (chat, stt, tts, decision, embedding).`)
  }
  const chosen = model.trim()
  if (!chosen) throw new CompanyAiInputError(`Choose a model for the ${slot} slot.`)
  // A pick is for the company's own key (eigenInference ignores it).
  const endpoint = await endpointModels()
  if (!endpoint) {
    throw new CompanyAiInputError('Save your endpoint and key under Settings → AI provider → Advanced first: the models offered are the ones it lists.')
  }
  if (isPoolModel(slot, chosen) && endpointRouteFor(slot, chosen, endpoint.listed) === null) {
    throw new CompanyAiInputError(`"${chosen}" is not listed by your endpoint (${endpointLabel(endpoint.baseUrl)}) for the ${slot} slot.`)
  }
  await store.setPick(slot, chosen, actorUserId)
}

/** Chooses the own provider's embedding model while none is fixed yet; it is tried first, then stays. */
async function setCompanyEmbeddingModel(model: string, store: CompanyAiStore): Promise<void> {
  const chosen = model.trim()
  if (!chosen) throw new CompanyAiInputError('Choose a model for the search slot.')
  const { embeddingModel } = await store.read()
  if (embeddingModel) throw new CompanyAiInputError(`The company's memory was built with "${embeddingModel}", so the search model stays that one.`)
  try {
    const endpoint = await companyEndpoint(null)
    if (!endpoint) throw new CompanyAiInputError('Save your endpoint and key under Settings → AI provider → Advanced first.')
    const listed = new Set((await listEndpointModels(endpoint)).map((m) => m.id))
    await checkEmbedding(endpoint, endpointRoute('embedding', chosen, listed).route)
  } catch (err) {
    // The provider's own answer is what the person needs to choose another model.
    throw new CompanyAiInputError(err instanceof Error ? err.message : String(err))
  }
  await store.pinEmbeddingModel(chosen)
}

/** The voice the company's own text-to-speech model speaks with; empty = none is sent. */
export async function setCompanyTtsVoice(voice: string, actorUserId: string, store: CompanyAiStore = companyAiStore()): Promise<void> {
  await store.setTtsVoice(voice.trim() || null, actorUserId)
}

/** A provider's models matching a search, for a person or the agent to choose from. */
export async function searchCompanyModels(
  query: string,
  endpointModels: EndpointModels = liveEndpointModels,
): Promise<OwnModel[]> {
  const endpoint = await endpointModels()
  if (!endpoint) throw new CompanyAiInputError('The company has no AI provider of its own. The owner saves one under Settings → AI provider → Advanced.')
  const q = query.trim().toLowerCase()
  return offeredModels(endpoint.models ?? []).filter((m) => m.id.toLowerCase().includes(q))
}

/** The chat models a co-worker may run on: the own provider's (the ones we know well first), or the pool on eigenInference. */
export async function coworkerChatModels(view?: CompanyAiView): Promise<Array<{ id: string; note: string; recommended: boolean }>> {
  const ai = view ?? (await readCompanyAiView())
  const known = ai.slots.find((s) => s.slot === 'chat')?.options ?? []
  if (ai.useEigenInference) return known
  // An unreadable list offers nothing here; Settings → AI provider shows why (endpointError).
  const ids = new Set(known.map((o) => o.id))
  return [...known, ...modelsForSlot(ai.ownModels, 'chat').filter((o) => !ids.has(o.id)).map((o) => ({ id: o.id, note: '', recommended: false }))]
}

/** Null when a co-worker may run on `model` here, else why not. On its own key the company names any model of its provider. */
export async function refuseCoworkerChatModel(model: string, endpointModels: EndpointModels = liveEndpointModels, store: CompanyAiStore = companyAiStore()): Promise<string | null> {
  const id = model.trim()
  try {
    const endpoint = id && !(await store.read()).useEigenInference ? await endpointModels() : null
    if (endpoint) endpointRoute('chat', id, endpoint.listed)
    else assertPoolModel('chat', id)
    return null
  } catch (err) {
    if (err instanceof LlmNotConfiguredError || err instanceof ModelNotInPoolError) return err.message
    throw err
  }
}

export type OwnProvider = { baseUrl: string; apiKey: string }
export type OwnModels = Record<ModelSlot, string>

export type OwnProviderOffer = {
  models: OwnModel[]
  /** What each category starts on: a model we know works, where the provider lists one. */
  suggested: Record<ModelSlot, string | null>
  /** The model the company's memory was built with; it cannot change. null = still free to choose. */
  embeddingFixed: string | null
}

export type OwnProviderDeps = {
  store: CompanyAiStore
  list: (endpoint: OwnProvider) => Promise<OwnModel[]>
  save: typeof saveProviderConfig
}

const liveOwnProviderDeps = (): OwnProviderDeps => ({ store: companyAiStore(), list: listEndpointModels, save: saveProviderConfig })

/** What a provider offers for each category, read with the key before anything is saved. */
export async function offerOwnProvider(endpoint: OwnProvider, deps: OwnProviderDeps = liveOwnProviderDeps()): Promise<OwnProviderOffer> {
  const [models, settings] = await Promise.all([deps.list(endpoint), deps.store.read()])
  const listed = new Set(models.map((m) => m.id))
  const suggested = Object.fromEntries(OWN_MODEL_SLOTS.map((slot) => [slot, endpointPool(slot, listed)[0]?.id ?? null])) as OwnProviderOffer['suggested']
  return { models: offeredModels(models), suggested, embeddingFixed: settings.embeddingModel }
}

const EMBEDDING_DIMENSIONS = 1536

/** One tiny embedding with the chosen model: it can never be changed later, so it must work before it is kept. */
async function checkEmbedding(endpoint: OwnProvider, route: string): Promise<void> {
  const res = await postModelRequest(
    `${endpoint.baseUrl.replace(/\/+$/, '')}/embeddings`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${endpoint.apiKey}` },
      signal: AbortSignal.timeout(30_000),
    },
    { model: route, dimensions: EMBEDDING_DIMENSIONS, input: 'ok' },
    true,
  )
  if (!res.ok) throw new CompanyAiInputError(`The search model "${route}" did not work (${res.status}): ${(await res.text()).slice(0, 300)}`)
  const body = fitEmbeddingResponse(route, await res.json(), EMBEDDING_DIMENSIONS, true) as { data?: Array<{ embedding?: unknown }> }
  const vector = body.data?.[0]?.embedding
  if (!Array.isArray(vector)) throw new CompanyAiInputError(`The search model "${route}" answered without an embedding. Choose an embedding model.`)
  if (vector.length !== EMBEDDING_DIMENSIONS) {
    throw new CompanyAiInputError(`The search model "${route}" is too large (${vector.length} values; at most ${EMBEDDING_DIMENSIONS} fit). Choose another one.`)
  }
}

/** The setup's own key: the provider and a model for every category, saved together or not at all. */
export async function setUpOwnProvider(
  input: OwnProvider & { models: OwnModels; voice: string | null },
  ownerId: string,
  deps: OwnProviderDeps = liveOwnProviderDeps(),
): Promise<void> {
  const listed = new Set((await deps.list(input)).map((m) => m.id))
  const settings = await deps.store.read()
  if (settings.embeddingModel && settings.embeddingModel !== input.models.embedding) {
    throw new CompanyAiInputError(`The company's memory was built with "${settings.embeddingModel}", so the search model stays that one.`)
  }
  // Throws where a known model is chosen that this provider does not list.
  const routes = Object.fromEntries(OWN_MODEL_SLOTS.map((slot) => [slot, endpointRoute(slot, input.models[slot], listed).route])) as OwnModels
  await checkEmbedding(input, routes.embedding)
  for (const slot of CHOOSABLE_SLOTS) await deps.store.setPick(slot, input.models[slot], ownerId)
  await deps.store.setTtsVoice(input.voice, ownerId)
  await deps.save({ userId: ownerId, provider: BYOK_ENDPOINT_PROVIDER, baseUrl: input.baseUrl, apiKey: input.apiKey, setActive: true })
  await deps.store.pinEmbeddingModel(input.models.embedding)
}
