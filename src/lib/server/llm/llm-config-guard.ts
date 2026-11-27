import { LlmNotConfiguredError } from '$lib/server/llm/errors'

/** Value baked into Dockerfile `build` stage only — must never be used at runtime. */
export const DOCKER_PLACEHOLDER_LLM_BASE_URL = 'https://example.com/v1'

export function isDockerPlaceholderLlmBaseUrl(baseUrl: string): boolean {
  const trimmed = baseUrl.trim()
  if (!trimmed) return false
  try {
    const host = new URL(trimmed).hostname.toLowerCase()
    return host === 'example.com' || host === 'www.example.com'
  } catch {
    return /example\.com/i.test(trimmed)
  }
}

/**
 * Rejects the Docker build-time placeholder endpoint before any HTTP call to example.com.
 * Only the self-hosted environment endpoint (LLM_BASE_URL + LLM_API_KEY) reaches here.
 */
export function assertNotDockerPlaceholderBaseUrl(baseUrl: string): void {
  if (!isDockerPlaceholderLlmBaseUrl(baseUrl)) return
  throw new LlmNotConfiguredError(
    `The endpoint is not configured for production: LLM_BASE_URL is the Docker placeholder (${DOCKER_PLACEHOLDER_LLM_BASE_URL}). Set LLM_BASE_URL and LLM_API_KEY in the deployment environment, or save an endpoint and key under Settings → AI provider → Advanced.`,
  )
}
