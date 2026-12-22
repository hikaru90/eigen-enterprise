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

/** OpenRouter's host: it processes in the US, so no company endpoint may point there (owner, 2026-12-16 / 2026-12-22). */
const REFUSED_ENDPOINT_HOST = 'openrouter.ai'

export const OPENROUTER_REFUSED =
  'OpenRouter cannot be used: it processes data in the US. Use eigenInference, or save an endpoint that runs in the EU (for example Opper: https://api.opper.ai/v3/compat) under Settings → AI provider → Advanced.'

/**
 * Refuses an endpoint on OpenRouter: when a provider is saved or tested, and again whenever a saved
 * or environment endpoint is loaded for a call. Decided by the URL's host only.
 */
export function assertEndpointHostAllowed(baseUrl: string): void {
  if (!URL.canParse(baseUrl.trim())) {
    throw new LlmNotConfiguredError(`The endpoint's base URL is not a valid URL: ${baseUrl.trim()}`)
  }
  if (isRefusedEndpointHost(baseUrl)) throw new LlmNotConfiguredError(OPENROUTER_REFUSED)
}

/** Whether a URL points at the refused host. For readiness hints; calls go through the assertion above. */
export function isRefusedEndpointHost(baseUrl: string): boolean {
  if (!URL.canParse(baseUrl.trim())) return false
  const host = new URL(baseUrl.trim()).hostname.toLowerCase().replace(/\.$/, '')
  return host === REFUSED_ENDPOINT_HOST || host.endsWith(`.${REFUSED_ENDPOINT_HOST}`)
}
