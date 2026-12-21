import type { AiBilling } from '../ai-usage/billing'
import type { ToolDescriptor } from './types'
import { z } from 'zod'
import { foldAiUsage, overviewSchema, type AiUsageRow } from '../ai-usage/overview'
import { KernelError } from './errors'

/**
 * The company's AI usage overview (plan/phase-ai-usage-overview.md §4): where the AI money goes,
 * by product and task, principal, model and day. Owner and admins; everyone else has
 * settings.my_ai_usage for their own. Settings → AI usage is a client of this tool.
 */

export const KERNEL_AI_USAGE_TOOL_NAMES = ['settings.ai_usage_overview', 'settings.ai_calls'] as const

export const KERNEL_AI_USAGE_MODULE_ID = 'kernel'

const inputSchema = z
  .object({
    /** First day included (YYYY-MM-DD, UTC); omitted: from the start. */
    from: z.iso.date().optional(),
    /** Last day included (YYYY-MM-DD, UTC); omitted: up to now. */
    to: z.iso.date().optional(),
    /** Only this principal's usage (a person or an AI co-worker, wish acdb941e); omitted: everyone. */
    user_id: z.string().min(1).optional(),
  })
  .strict()

/** The closed outcomes of one model-call attempt (activity_call_log.outcome). */
const CALL_OUTCOMES = ['ok', 'error', 'cut_short'] as const

export const callsInputSchema = z
  .object({
    /** Earliest moment included (ISO date-time, UTC); omitted: no lower bound. */
    since: z.iso.datetime({ offset: true }).optional(),
    /** Latest moment included (ISO date-time, UTC); omitted: up to now. */
    until: z.iso.datetime({ offset: true }).optional(),
    /** Only this task (the AI task catalog id, e.g. speech.stt). */
    task: z.string().min(1).optional(),
    /** Only attempts that ended this way. */
    outcome: z.enum(CALL_OUTCOMES).optional(),
    /** Only this principal's calls (a person or an AI co-worker). */
    user_id: z.string().min(1).optional(),
    /** Only the calls of this trace (one question / run: a chat reply's turns, tools and background work); a call's traceId. */
    trace_id: z.uuid().optional(),
    /** How many attempts, newest first (default 50, at most 200). */
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict()

export type AiCallsFilter = {
  since: string | null
  until: string | null
  task: string | null
  outcome: (typeof CALL_OUTCOMES)[number] | null
  userId: string | null
  traceId: string | null
  limit: number
}

export const aiCallSchema = z.object({
  at: z.string(),
  userId: z.string(),
  name: z.string(),
  task: z.string().nullable(),
  /** The model the attempt was routed to; "eigenInference" for a call on eigenInference that named none. */
  model: z.string().nullable(),
  operation: z.string(),
  attempt: z.number().nullable(),
  outcome: z.enum(CALL_OUTCOMES).nullable(),
  durationMs: z.number().nullable(),
  costUsd: z.number(),
  /** What the attempt failed with; null when it did not fail or the log kept no error text. Never the call's input. */
  error: z.string().nullable(),
  /** The trace of the work that caused the call (one question / run): every call sharing it belongs together; null when none. */
  traceId: z.string().nullable(),
  /** Tokens the gateway reported for the attempt; null when not recorded. */
  promptTokens: z.number().nullable(),
  completionTokens: z.number().nullable(),
  /** Prompt tokens served from the provider's prompt cache; null when not recorded. */
  cachedTokens: z.number().nullable(),
})
export type AiCall = z.infer<typeof aiCallSchema>

export const callsOutputSchema = z.object({ calls: z.array(aiCallSchema) })

/** Server-side read behind the tools (live: $lib/server/ai-usage/store). */
export type AiUsagePort = {
  /** The cost log's LLM rows of the period, grouped by principal, task, model and UTC day. */
  rows(period: { from: string | null; to: string | null }): Promise<AiUsageRow[]>
  /** How the hosting invoices eigenInference (EE_AI_BILLING_*); null = self-hosted or no eigenInference. Throws on a partial set. */
  billing(): Promise<AiBilling | null>
  /** The company's model-call attempts matching the filter, newest first (only what aiCallSchema names). */
  calls(filter: AiCallsFilter): Promise<AiCall[]>
}

export type AiUsageToolDeps = { port: AiUsagePort }

export function createAiUsageTools(deps: AiUsageToolDeps): ToolDescriptor[] {
  return [
    {
      name: 'settings.ai_usage_overview',
      module: KERNEL_AI_USAGE_MODULE_ID,
      summary:
        'Where the company’s AI money went: totals, every AI product with its tasks, every person and AI co-worker with their per-product split, every model, and the spend of each day. Optional {from, to} as YYYY-MM-DD (UTC, both included); without them everything on record. Optional user_id narrows every fold to one person or AI co-worker (e.g. a co-worker\'s token usage and cost). costUsd is the USD the gateway logged. On the hosted plan with eigenInference, billing names the markup and the USD→EUR rate with its day, and every amount also has providerUsd (what the provider reported for the eigenInference calls) and invoicedEur (what the company is invoiced: providerUsd × markup × usdToEur). Owner and admins; for your own usage use settings.my_ai_usage.',
      auditClass: 'read',
      inputSchema,
      outputSchema: overviewSchema,
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => {
        const { from = null, to = null, user_id: userId } = inputSchema.parse(input ?? {})
        if (from !== null && to !== null && from > to) {
          throw new KernelError('invalid_input', `The period ends (${to}) before it starts (${from}).`)
        }
        const [rows, billing] = await Promise.all([deps.port.rows({ from, to }), deps.port.billing()])
        return foldAiUsage(userId === undefined ? rows : rows.filter((r) => r.userId === userId), { from, to }, billing)
      },
    },
    {
      name: 'settings.ai_calls',
      module: KERNEL_AI_USAGE_MODULE_ID,
      summary:
        'The company’s model calls one attempt at a time, newest first: when, who, task, model, which attempt, how it ended (ok · error · cut_short), how long it took, what it cost, its tokens (promptTokens, completionTokens, cachedTokens; null when not recorded), its traceId (the question or run that caused it: calls sharing a traceId belong to one question; null when none) and, for a failed attempt, the error. Never the call’s input. Optional {since, until} (ISO date-time), task (e.g. speech.stt), outcome, user_id, trace_id (one question’s calls), limit (default 50, at most 200). For diagnosing slow or failing AI (a timed-out transcription, a provider error); settings.ai_usage_overview has the totals. Owner and admins.',
      auditClass: 'read',
      inputSchema: callsInputSchema,
      outputSchema: callsOutputSchema,
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => {
        const { since = null, until = null, task = null, outcome = null, user_id = null, trace_id = null, limit = 50 } = callsInputSchema.parse(input ?? {})
        if (since !== null && until !== null && Date.parse(since) > Date.parse(until)) {
          throw new KernelError('invalid_input', `The period ends (${until}) before it starts (${since}).`)
        }
        return { calls: await deps.port.calls({ since, until, task, outcome, userId: user_id, traceId: trace_id, limit }) }
      },
    },
  ]
}
