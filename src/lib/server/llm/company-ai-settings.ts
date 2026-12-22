import { env } from '$lib/server/env/private-env'
import { companyAiStore, type CompanyAiStore } from './company-ai'
import { LlmNotConfiguredError } from './errors'
import {
  CHOOSABLE_SLOTS,
  endpointPool,
  endpointRouteFor,
  isChoosableSlot,
  isPoolModel,
  poolFor,
  poolProviderLabel,
  recommendedModel,
  type PoolProvider,
  type ChoosableSlot,
} from './model-pool'
import { readPlatformAiConfig, type PlatformAiProviderName } from './platform-ai'
import { companyEndpointModels } from './slots'
import { BYOK_ENDPOINT_PROVIDER } from './types'

/**
 * Settings → AI (CB1), one service behind the page and the agent's settings.update: the
 * "Use eigenInference" switch, the four choosable slots (a pool model, or the provider's pick) and
 * the install's fixed embedding model. The UI and the registry are both clients of this.
 *
 * The models offered are the ones the company's models come from: eigenInference's provider
 * (Opper) while the switch is on, else the pool models the company's own endpoint lists
 * (`GET /models`, endpoint-models.ts; the gateway resolves the same way, slots.ts).
 */

export type SlotChoice = {
  slot: ChoosableSlot
  /** What the company runs on for this slot now. */
  model: string
  /** null = the provider's pick (the company never chose). */
  pick: string | null
  /** The models the provider serves for the slot, its recommendation first. */
  options: Array<{ id: string; note: string; recommended: boolean }>
  /** False when the slot's model is one the provider does not serve: its calls fail until an owner or admin picks another. */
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
}

/** eigenInference is Opper only (owner 2026-12-16): never OpenRouter, even before the hosting connects it. */
const EIGEN_INFERENCE_POOL: PoolProvider = 'opper' satisfies PlatformAiProviderName

/** The company endpoint's base URL and the model ids it lists, or null when no endpoint is saved. */
export type EndpointModels = () => Promise<{ baseUrl: string; listed: ReadonlySet<string> } | null>

const liveEndpointModels: EndpointModels = () => companyEndpointModels(null)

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
        model: settings.picks[slot] ?? recommendedModel(slot, EIGEN_INFERENCE_POOL),
        pick: settings.picks[slot],
        options: [],
        available: false,
      })),
      embeddingModel: settings.embeddingModel,
      endpointError: err.message,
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
          // No pick and nothing listed: the slot names Opper's model and shows it unavailable (its calls fail, slots.ts).
          const model = settings.picks[slot] ?? options[0]?.id ?? recommendedModel(slot, EIGEN_INFERENCE_POOL)
          return {
            slot,
            model,
            pick: settings.picks[slot],
            options: options.map((m, i) => ({ id: m.id, note: m.note, recommended: i === 0 })),
            available: isPoolModel(slot, model) && endpointRouteFor(slot, model, endpoint.listed) !== null,
          }
        })
      : [],
    embeddingModel: settings.embeddingModel,
    endpointError: null,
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

/** Sets a slot to a pool model the company's endpoint lists (stored as chosen: a company that picked a model keeps it if the pool's pick moves). */
export async function setCompanySlotModel(
  slot: string,
  model: string,
  actorUserId: string,
  store: CompanyAiStore = companyAiStore(),
  endpointModels: EndpointModels = liveEndpointModels,
): Promise<void> {
  if (!isChoosableSlot(slot)) {
    throw new CompanyAiInputError(`"${slot}" is not a slot you can choose (chat, stt, tts, decision; embedding is fixed per install).`)
  }
  // A pick is for the company's own key (eigenInference ignores it), so it is checked against the endpoint's list.
  const endpoint = await endpointModels()
  if (!endpoint) {
    throw new CompanyAiInputError('Save your endpoint and key under Settings → AI provider → Advanced first: the models offered are the ones it lists.')
  }
  const listed = endpointPool(slot, endpoint.listed).map((m) => m.id)
  const choose = listed.length ? `Choose one of: ${listed.join(', ')}.` : `It lists none of the models we run on for the ${slot} slot.`
  if (!isPoolModel(slot, model)) {
    throw new CompanyAiInputError(`"${model}" is not in the model pool for the ${slot} slot. ${choose}`)
  }
  if (!listed.includes(model)) {
    throw new CompanyAiInputError(`"${model}" is not listed by your endpoint (${endpointLabel(endpoint.baseUrl)}) for the ${slot} slot. ${choose}`)
  }
  await store.setPick(slot, model, actorUserId)
}
