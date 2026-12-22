import { OWN_MODEL_SLOTS } from '$lib/ai/own-models'
import type { OwnModels, OwnProvider } from '$lib/server/llm/company-ai-settings'
import type { ResolvedLlmConfig } from '$lib/server/llm/types'

export type ProviderInput = {
  provider: string
  baseUrl: string
  apiKey: string
  modelChat: string | null
  modelEmbedding: string | null
}

/** The setup's own key: an address and a key, and (to save it) a model for every category. */
export function parseOwnProviderInput(body: unknown): { endpoint: OwnProvider; models: OwnModels | null; voice: string | null } | { error: string } {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const baseUrl = text(raw.baseUrl).replace(/\/+$/, '')
  if (!/^https?:\/\//.test(baseUrl) || !URL.canParse(baseUrl)) return { error: 'The address must be a full URL, starting with https://' }
  if (!text(raw.apiKey)) return { error: 'API key is required.' }
  const endpoint = { baseUrl, apiKey: text(raw.apiKey) }
  if (raw.models === undefined) return { endpoint, models: null, voice: null }
  const given = (typeof raw.models === 'object' && raw.models !== null ? raw.models : {}) as Record<string, unknown>
  const models = Object.fromEntries(OWN_MODEL_SLOTS.map((slot) => [slot, text(given[slot])])) as OwnModels
  const missing = OWN_MODEL_SLOTS.filter((slot) => !models[slot])
  if (missing.length) return { error: `Choose a model for every category (missing: ${missing.join(', ')}).` }
  return { endpoint, models, voice: text(raw.voice) || null }
}

/** A scripted install's credential: a provider with its chat and embedding models. */
export function parseProviderInput(body: unknown): { config: ResolvedLlmConfig } | { error: string } {
  if (typeof body !== 'object' || body === null) {
    return { error: 'Invalid request body.' }
  }
  const raw = body as Record<string, unknown>
  const provider = typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : ''
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''
  const modelChat = typeof raw.modelChat === 'string' ? raw.modelChat.trim() : ''
  const modelEmbedding = typeof raw.modelEmbedding === 'string' ? raw.modelEmbedding.trim() : ''

  if (!provider) {
    return { error: 'Pick a provider to continue.' }
  }
  if (!baseUrl) {
    return { error: 'Base URL is required.' }
  }
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    return { error: 'Base URL must start with http:// or https://' }
  }
  if (!apiKey) {
    return { error: 'API key is required.' }
  }

  if (!modelChat) {
    return { error: 'A chat model is required.' }
  }
  if (!modelEmbedding) {
    return { error: 'An embedding model is required — memory features depend on it.' }
  }

  return {
    config: {
      provider,
      baseUrl: baseUrl.replace(/\/$/, ''),
      apiKey,
      modelChat,
      modelEmbedding,
    },
  }
}
