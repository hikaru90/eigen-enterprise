import type { ResolvedLlmConfig } from '$lib/server/llm/types'

export type ProviderInput = {
  provider: string
  baseUrl: string
  apiKey: string
  modelChat: string | null
  modelEmbedding: string | null
}

/** An own endpoint's credential shape: a chat model and an embedding model (memory depends on it) are required. */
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
