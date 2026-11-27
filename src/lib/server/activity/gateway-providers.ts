import { PLATFORM_AI_PROVIDER } from '$lib/server/llm/platform-ai'
import { BYOK_ENDPOINT_PROVIDER, type LlmProviderKind } from '$lib/server/llm/types'

/**
 * Activity page lists billable LLM gateway traffic only (per requirements: transparent gateway usage).
 * New rows use {@link BYOK_ACTIVITY_PROVIDER} or {@link PLATFORM_AI_ACTIVITY_PROVIDER}; older
 * rows may still carry `eurouter`, `openrouter` (bring your own key before the endpoint) or `llm`.
 */
export const BYOK_ACTIVITY_PROVIDER = BYOK_ENDPOINT_PROVIDER

/** The platform AI from hosting (PLATFORM_LLM_*): the inference a hosted box runs on. */
export const PLATFORM_AI_ACTIVITY_PROVIDER = PLATFORM_AI_PROVIDER

export const AGENT_TOOL_ACTIVITY_PROVIDER = 'agent' as const

export const ACTIVITY_PAGE_LLM_PROVIDERS = [
  BYOK_ACTIVITY_PROVIDER,
  PLATFORM_AI_ACTIVITY_PROVIDER,
  'eurouter',
  'openrouter',
  'llm',
] as const

/** Map resolved LLM config to the activity_call_log provider label: the hosting's, or the company's own key. */
export function activityProviderForLlmConfig(
  provider: LlmProviderKind,
): typeof BYOK_ACTIVITY_PROVIDER | typeof PLATFORM_AI_ACTIVITY_PROVIDER {
  return provider === PLATFORM_AI_PROVIDER ? PLATFORM_AI_ACTIVITY_PROVIDER : BYOK_ACTIVITY_PROVIDER
}
