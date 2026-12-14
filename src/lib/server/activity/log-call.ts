import type { AiTaskId } from '$lib/ai-usage/tasks'
import { isUuidV4 } from '$lib/random-uuid'
import type { AppDatabase } from '$lib/server/db/context'
import { activityCallLog } from '$lib/server/db/schema'
import { resolveTenantUserId } from '$lib/server/db/tenant-context'
import type { CallTokens } from '$lib/server/llm/gateway-cost'
import { priceCall } from '$lib/server/pricing'
import { getCurrentTool, getCurrentTraceGroupId } from './trace-context'

/** The closed outcomes of one model-call attempt (activity_call_log.outcome). */
export const ACTIVITY_CALL_OUTCOMES = ['ok', 'error', 'cut_short'] as const
export type ActivityCallOutcome = (typeof ACTIVITY_CALL_OUTCOMES)[number]

/** activity_call_log.group_id is uuid — non-UUID trace ids must not fail the caller. */
function resolveActivityGroupId(explicit?: string): string | undefined {
  const candidate = explicit?.trim() || getCurrentTraceGroupId()?.trim()
  if (!candidate) return undefined
  return isUuidV4(candidate) ? candidate : undefined
}

export async function logActivityCall(
  db: AppDatabase,
  userId: string,
  input: {
    provider: string
    operation: string
    /** What the call was for (the task catalog); null for rows that are no model call. */
    task: AiTaskId | null
    /** The model the call was routed to; absent for rows that are no model call. */
    model?: string
    baseCostUsd: number
    /** Hostname derived from the gateway base URL (billable LLM calls only). */
    gatewayHost?: string | null
    context?: string
    errorMessage?: string
    groupId?: string
    /** The agent-visible tool that made the call; defaults to the trace's current tool (runWithTool). */
    tool?: string
    durationMs?: number
    /** Token counts the gateway reported (billable model calls), cache reads and writes included. */
    tokens?: CallTokens
    /** Which attempt of a model call this row is (1-based); absent for rows that are no model call. */
    attempt?: number
    /** How the attempt ended; absent for rows that are no model call. */
    outcome?: ActivityCallOutcome
  },
): Promise<void> {
  if (input.attempt !== undefined && (!Number.isInteger(input.attempt) || input.attempt < 1)) {
    throw new Error(`A model call's attempt must be a positive integer, got ${input.attempt}`)
  }
  const priced = priceCall(input.baseCostUsd)
  const contextParts: string[] = []
  if (input.context?.trim()) {
    contextParts.push(`input=${input.context}`)
  }
  if (input.errorMessage?.trim()) {
    contextParts.push(`error=${input.errorMessage}`)
  }
  const combinedContext = contextParts.join(' | ')
  // Truncate context to 300 chars max for storage.
  const context = combinedContext
    ? combinedContext.length > 300
      ? combinedContext.slice(0, 297) + '...'
      : combinedContext
    : null
  const logUserId = resolveTenantUserId(userId)
  await db.insert(activityCallLog).values({
    userId: logUserId,
    provider: input.provider,
    gatewayHost: input.gatewayHost?.trim() ? input.gatewayHost.trim().toLowerCase() : null,
    operation: input.operation,
    task: input.task,
    model: input.model ?? null,
    context,
    baseCostUsd: priced.baseCostUsd,
    markupUsd: priced.markupUsd,
    totalCostUsd: priced.totalCostUsd,
    markupRate: priced.markupRate,
    groupId: resolveActivityGroupId(input.groupId),
    tool: input.tool?.trim() || getCurrentTool() || null,
    durationMs: input.durationMs,
    promptTokens: input.tokens?.prompt ?? null,
    completionTokens: input.tokens?.completion ?? null,
    cachedTokens: input.tokens?.cacheRead ?? null,
    cacheWriteTokens: input.tokens?.cacheWrite ?? null,
    attempt: input.attempt ?? null,
    outcome: input.outcome ?? null,
  })
}
