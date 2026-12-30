import type { AttemptSpec, BenchSuite } from './types'

/**
 * What the models of eigenInference cost, and what a run is expected to cost. The prices are the list
 * prices of https://api.opper.ai/v3/models (public, no key), read on PRICES_READ_ON. They are used for
 * the estimate and for the amount the meter holds back before a call; what a call really cost is always
 * the provider's own figure (meter.ts). A model that is not listed here is refused, not guessed.
 */
export const PRICES_READ_ON = '2026-12-30'
export const OPPER_BASE_URL = 'https://api.opper.ai/v3/compat'

export const CHAT_MODEL = 'mistral/deepseek-v4-1-flash-1017'
export const EMBEDDING_MODEL = 'ovhcloud/Qwen3-Embedding-8B'
export const DECISION_MODEL = 'ovhcloud/clef-flash'
/** The LongMemEval judge: another vendor's model than the assistant's, by its pool id and its route. */
export const JUDGE_POOL_MODEL = 'mistralai/mistral-large-4-0'
export const JUDGE_MODEL = 'mistral:eu/mistral-large-4'

/** USD per million tokens. */
export const PRICES: Record<string, { input: number; output: number }> = {
  [CHAT_MODEL]: { input: 0.33, output: 1.32 },
  [DECISION_MODEL]: { input: 0.03470481, output: 0 },
  [EMBEDDING_MODEL]: { input: 0.10662, output: 0 },
  [JUDGE_MODEL]: { input: 0.77, output: 2.31 },
}

/** The longest answer assumed when a request names no limit. */
const UNBOUNDED_OUTPUT_TOKENS = 131_072

/**
 * The most a request can cost: a token is at least one byte, so the body's bytes bound its input tokens.
 * Null: the model has no listed price.
 */
export function worstCaseUsd(model: string, bodyBytes: number, maxTokens: number | null): number | null {
  const price = PRICES[model]
  if (!price) return null
  return (bodyBytes * price.input + (price.output === 0 ? 0 : (maxTokens ?? UNBOUNDED_OUTPUT_TOKENS) * price.output)) / 1e6
}

/**
 * Tokens one attempt is ASSUMED to use, before any real run has been measured: replace these with the
 * measured averages after the first one. Input is priced without the cache discount.
 */
export const ASSUMED_TOKENS: Record<BenchSuite, Array<{ model: string; input: number; output: number }>> = {
  // ~20 model steps of ~25k tokens, the played person, and the closed questions around each turn.
  errands: [{ model: CHAT_MODEL, input: 500_000, output: 15_000 }, { model: DECISION_MODEL, input: 60_000, output: 0 }],
  // ~120 messages asked "worth keeping?", ~40 kept and enriched, one question of ~12 steps, one verdict.
  longmemeval: [
    { model: CHAT_MODEL, input: 500_000, output: 50_000 },
    { model: DECISION_MODEL, input: 150_000, output: 0 },
    { model: EMBEDDING_MODEL, input: 60_000, output: 0 },
    { model: JUDGE_MODEL, input: 2_000, output: 100 },
  ],
  planted: [{ model: CHAT_MODEL, input: 350_000, output: 10_000 }, { model: DECISION_MODEL, input: 60_000, output: 0 }, { model: EMBEDDING_MODEL, input: 10_000, output: 0 }],
}

export function estimateUsd(specs: AttemptSpec[]): number {
  return specs.reduce((sum, s) => sum + ASSUMED_TOKENS[s.suite].reduce((n, t) => n + (t.input * PRICES[t.model]!.input + t.output * PRICES[t.model]!.output) / 1e6, 0), 0)
}
