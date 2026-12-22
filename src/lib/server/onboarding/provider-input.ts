import { BYOK_ENDPOINT_PROVIDER } from '$lib/server/llm/types'
import type { ResolvedLlmConfig } from '$lib/server/llm/types'

export type ProviderInput = {
  provider: string
  baseUrl: string
  apiKey: string
  modelChat: string | null
  modelEmbedding: string | null
}

/** The credential shape: an own endpoint needs an address and a key; another provider id also its chat and embedding models. */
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

  // An own endpoint without models: the pool picks from what it lists (the route checks that it does).
  if (provider === BYOK_ENDPOINT_PROVIDER && !modelChat && !modelEmbedding) {
    return { config: { provider, baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, modelChat: null, modelEmbedding: null } }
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
