import { formatAiEur, type AiBilling } from '$lib/ai-usage/billing'
import { formatAiUsd } from '$lib/ai-usage/format'
import type { CapturedTrace } from '$lib/server/activity/trace-context'
import type { TraceCallRow } from '$lib/server/activity/trace-cost'
import { foldReplyCost } from '$lib/server/chat/reply-cost'
import type { DurableConversationRow } from './conversation-index'
import { markQuestionEnded, type FinalStep } from './final-step'

/**
 * The reply budget of the company brain (owner, 2026-12-15: nobody should fear that a question runs
 * off on a tangent and costs tens of cents or a euro). A question is one person turn with all its
 * model steps. It has two limits:
 *
 * - at most {@link QUESTION_MAX_STEPS} model steps (fixed);
 * - at most the company's "Most one answer may cost" (company_ai.reply_budget, set through
 *   settings.ai_reply_budget_set), in the currency the AI usage overview shows.
 *
 * Before each model step of a brain chat turn the harness asks {@link QuestionBudget.beforeStep}.
 * When the question already reached either limit, that step is the last one: the model is offered
 * no tool call (tool_choice none; a tool call it returns anyway is dropped) and gets a short
 * harness note — answer with what you have, say what is not done yet, offer to continue. A
 * "continue" is a new question with a fresh budget. AI co-workers have their own cap
 * (spendCapUsd) and background runs are no question: neither is counted here.
 *
 * Cost so far = the question's trace, read from the gateway's cost log (activity_call_log by
 * group id) — the same rows and the same fold as the reply's cost line (src/lib/server/chat/
 * reply-cost.ts), so the ceiling is the number the person sees under the answer: the brain's own
 * steps, every tool that called a model, and background work the question set off that already
 * ran. An in-memory sum of the steps' reported cost was the alternative; it would miss the tools'
 * and the background work's model calls, and the gateway does not hand the cost back to the
 * durable agent anyway. Each gateway call writes its row before it returns, so the read before
 * the next step sees every step so far.
 */

export const QUESTION_MAX_STEPS = 12

/** The currency the AI usage overview shows: invoiced EUR where this server invoices eigenInference, else USD. */
export type BudgetCurrency = 'EUR' | 'USD'

export function budgetCurrency(billing: AiBilling | null): BudgetCurrency {
  return billing === null ? 'USD' : 'EUR'
}

export function formatBudgetAmount(amount: number, currency: BudgetCurrency): string {
  return currency === 'EUR' ? formatAiEur(amount) : formatAiUsd(amount)
}

/** What a question's model calls cost, in the overview's currency (the reply cost line's amount). */
export function questionSpent(rows: readonly TraceCallRow[], billing: AiBilling | null): number {
  const cost = foldReplyCost(rows, billing, true)
  return billing === null ? cost.costUsd : (cost.invoicedEur ?? 0)
}


/** The harness note that ends a question. Plain words for the model; it answers in the person's language. */
export function finalStepNote(reason: FinalStep['reason'], detail: { spent?: string; limit?: string } = {}): string {
  const why =
    reason === 'steps'
      ? `this question has used its ${QUESTION_MAX_STEPS} model steps`
      : `this question has cost ${detail.spent} so far, which reaches the company's limit of ${detail.limit} for one answer`
  return [
    `[harness note] The budget for this question is used up: ${why}.`,
    'Do not call any tool now. Answer with what you have, say plainly what is not done yet, and offer to continue if they say so (a "continue" is a new question with a fresh budget).',
  ].join(' ')
}

export type QuestionBudgetDeps = {
  /** The agent whose chat turns are questions (the company brain, ORCHESTRATOR_AGENT_ID). */
  agentId: string
  /** "Most one answer may cost", in the overview's currency. */
  limit(): Promise<number>
  /** This server's EUR billing (EE_AI_BILLING_*), which also says the overview's currency. */
  billing(): Promise<AiBilling | null>
  /** The model calls the question's trace caused so far. */
  traceRows(traceId: string): Promise<TraceCallRow[]>
}

export type QuestionBudget = {
  /** Before one model step of a conversation's turn: null = go on; a FinalStep = this step is the last. */
  beforeStep(row: DurableConversationRow, trace: CapturedTrace): Promise<FinalStep | null>
}

export function createQuestionBudget(deps: QuestionBudgetDeps): QuestionBudget {
  /**
   * Steps per question, keyed by the trace's own token counter: the one object every capture of
   * the turn's trace shares (trace-context.ts), so a settled question's count goes with it.
   */
  const steps = new WeakMap<object, number>()
  return {
    async beforeStep(row, trace) {
      // A question is a person's turn with the brain: not a co-worker's, not a background run.
      if (row.agentId !== deps.agentId || row.runPrincipalId !== null) return null
      const step = (steps.get(trace.counter) ?? 0) + 1
      steps.set(trace.counter, step)
      if (step >= QUESTION_MAX_STEPS) {
        markQuestionEnded(trace, 'steps')
        return { reason: 'steps', note: finalStepNote('steps') }
      }
      const [limit, billing, rows] = await Promise.all([deps.limit(), deps.billing(), deps.traceRows(trace.groupId)])
      if (!Number.isFinite(limit) || limit <= 0) throw new Error(`The reply budget must be a positive amount, got ${limit}`)
      const spent = questionSpent(rows, billing)
      if (spent < limit) return null
      const currency = budgetCurrency(billing)
      markQuestionEnded(trace, 'cost')
      return {
        reason: 'cost',
        note: finalStepNote('cost', { spent: formatBudgetAmount(spent, currency), limit: formatBudgetAmount(limit, currency) }),
      }
    },
  }
}

/** Production: the stored amount and the trace's rows on the admin connection, this process's billing. */
export function liveQuestionBudget(agentId: string): QuestionBudget {
  const store = async () => (await import('$lib/server/llm/company-reply-budget-store')).companyReplyBudgetStore
  return createQuestionBudget({
    agentId,
    limit: async () => (await store()).readForStep(),
    billing: async () => (await import('$lib/server/ai-usage/billing-env')).aiBillingFromEnv(),
    traceRows: async (traceId) => (await store()).traceRows(traceId),
  })
}

export { finalStepAnswer, questionEndOf, type FinalStep } from './final-step'
