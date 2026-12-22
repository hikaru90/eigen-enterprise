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

/**
 * Hosts of US AI providers (and US gateways to them). No company endpoint may point there: every US
 * provider is out (owner, 2026-12-16 / 2026-12-22), their EU regions included, since the operator
 * is a US company. An entry covers the host itself and everything below it.
 */
export const US_PROVIDER_HOSTS = [
  'openrouter.ai',
  'openai.com',
  'azure.com',
  'azure-api.net',
  'githubcopilot.com',
  'github.ai',
  'anthropic.com',
  'claude.ai',
  'googleapis.com',
  'amazonaws.com',
  'api.aws',
  'groq.com',
  'x.ai',
  'together.ai',
  'together.xyz',
  'fireworks.ai',
  'perplexity.ai',
  'cerebras.ai',
  'sambanova.ai',
  'deepinfra.com',
  'replicate.com',
  'nvidia.com',
  'huggingface.co',
  'huggingface.cloud',
  'cloudflare.com',
  'vercel.sh',
  'vercel.ai',
  'hyperbolic.xyz',
  'baseten.co',
  'lambda.ai',
  'databricks.com',
  'voyageai.com',
] as const

export const US_PROVIDER_REFUSED =
  'US AI providers cannot be used. Use eigenInference, or save an endpoint run by an EU provider (for example Opper: https://api.opper.ai/v3/compat) under Settings → AI provider → Advanced.'

/**
 * Refuses an endpoint at a US provider: when a provider is saved or tested, and again whenever a
 * saved or environment endpoint is loaded for a call. Decided by the URL's host only.
 */
export function assertEndpointHostAllowed(baseUrl: string): void {
  if (!URL.canParse(baseUrl.trim())) {
    throw new LlmNotConfiguredError(`The endpoint's base URL is not a valid URL: ${baseUrl.trim()}`)
  }
  if (isRefusedEndpointHost(baseUrl)) throw new LlmNotConfiguredError(US_PROVIDER_REFUSED)
}

/** Whether a URL points at a refused host. For readiness hints; calls go through the assertion above. */
export function isRefusedEndpointHost(baseUrl: string): boolean {
  if (!URL.canParse(baseUrl.trim())) return false
  const host = new URL(baseUrl.trim()).hostname.toLowerCase().replace(/\.$/, '')
  return US_PROVIDER_HOSTS.some((refused) => host === refused || host.endsWith(`.${refused}`))
}
