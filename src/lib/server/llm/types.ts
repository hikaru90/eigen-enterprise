import type { PlatformAiProviderName } from './platform-ai'

/**
 * Provider id as stored per-user (llm_provider_config.provider). Known ids today:
 * {@link BYOK_ENDPOINT_PROVIDER}, plus any id an endpoint was saved under —
 * the column is free-form text, so new providers never need migrations.
 */
export type LlmProviderKind = string

/**
 * Bring your own key (Settings → AI → Advanced): one OpenAI-compatible endpoint + key. Which
 * service sits behind the URL (Opper, EUrouter, a gateway of your own) is never
 * inferred from it, except that OpenRouter's host is refused (llm-config-guard.ts); it routes by the model pool's ids for every slot, like eigenInference.
 */
export const BYOK_ENDPOINT_PROVIDER = 'endpoint' as const

export type ResolvedLlmConfig = {
  provider: LlmProviderKind
  /**
   * eigenInference only (provider 'platform'): who serves it (PLATFORM_LLM_PROVIDER,
   * platform-ai.ts). It decides the model ids, speech, decision and cost endpoints.
   */
  eigenInferenceProvider?: PlatformAiProviderName
  /** eigenInference only: the box's attribution tag at the provider (PLATFORM_LLM_USAGE_TAG, platform-ai.ts). */
  eigenInferenceUsageTag?: string
  baseUrl: string
  apiKey: string
  modelChat: string | null
  modelEmbedding: string | null
}

/**
 * Where an LLM call's text comes from, declared by its caller. `'memory'`: a person's private
 * Memory — thoughts, tasks, projects, notes, check-ins and the questions asked of them. The
 * gateway keeps such a call's cost, tokens, model and timing and never its text: no prompt or
 * answer in server logs, no preview in the AI usage log (activity_call_log.context), no
 * `$ai_input` / `$ai_output_choices` in PostHog's `$ai_generation`.
 */
export type LlmContentOrigin = 'memory'
