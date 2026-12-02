import type { CompactionPolicy } from './pi-durable'

/**
 * When a conversation's history is compacted (wish e4b3ffab, 2026-12-03). pi-durable
 * compacts on its own once the model context passes a threshold: older entries are
 * summarized (compaction-summary.ts writes the summary through the gateway, cost tracked)
 * and the summary replaces them in what the model sees; storage — and the chat
 * transcript the person reads — keep everything. This names the thresholds explicitly
 * instead of inheriting the library defaults silently.
 *
 *  - background compaction starts `backgroundTokens` below the blocking threshold,
 *    so normally nobody waits for a summary;
 *  - above `contextWindow - reserveTokens` the next request waits for one (room for
 *    two full answers stays free);
 *  - about `keepRecentTokens` of the newest context stays verbatim.
 */

export type CompactionModel = { contextWindow: number; maxTokens: number }

const BACKGROUND_TOKENS = 32_768
const KEEP_RECENT_TOKENS = 20_000

export function chatCompactionPolicy(model: CompactionModel): CompactionPolicy {
  const reserveTokens = model.maxTokens * 2
  const backgroundAt = model.contextWindow - reserveTokens - BACKGROUND_TOKENS
  if (backgroundAt <= KEEP_RECENT_TOKENS) {
    throw new Error(
      `a context window of ${model.contextWindow} tokens cannot hold the answer reserve (${reserveTokens}), the background band (${BACKGROUND_TOKENS}) and the verbatim tail (${KEEP_RECENT_TOKENS})`,
    )
  }
  return {
    enabled: true,
    reserveTokens,
    keepRecentTokens: KEEP_RECENT_TOKENS,
    backgroundTokens: BACKGROUND_TOKENS,
  }
}

/** The context sizes (tokens) at which a compaction starts in the background / blocks the next request. */
export function compactionThresholds(
  policy: CompactionPolicy,
  contextWindow: number,
): { backgroundAt: number; blockingAt: number } {
  const blockingAt = contextWindow - policy.reserveTokens
  return { blockingAt, backgroundAt: blockingAt - policy.backgroundTokens }
}
