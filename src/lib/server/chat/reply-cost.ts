import { invoicedEur, type AiBilling } from '$lib/ai-usage/billing'
import { UNATTRIBUTED_ID } from '$lib/ai-usage/overview'
import type { ReplyCost, ReplyCostPart } from '$lib/ai-usage/usage'
import type { BudgetEnd } from '$lib/chat/chat-stream-types'
import { PLATFORM_AI_ACTIVITY_PROVIDER } from '$lib/server/activity/gateway-providers'
import { captureTrace, openTraceWork, runWithTrace } from '$lib/server/activity/trace-context'
import { readTraceCostLive, type TraceCallRow, type TraceCostRead } from '$lib/server/activity/trace-cost'
import { questionEndOf } from '$lib/server/agent/final-step'
import { aiBillingFromEnv } from '$lib/server/ai-usage/billing-env'

/**
 * What one assistant reply cost (proposal 30a8d920; complete since owner 2026-12-14, plan/
 * reply-cost-complete.md): the reply runs in its own trace, and everything that trace caused lands
 * in the gateway's cost log under its group id — the model's own turns, every tool it ran (each
 * row names the tool) and the background work it set off (capture judge, enrichment, title …,
 * which carry the trace and run under it again). The cost is read live from the log by the trace,
 * never frozen: while work the reply set off is still open, it is "so far" (settled: false).
 */

/**
 * `budgetEnd`: the reply was its question's last step (question-budget.ts) — the harness says so
 * on the trace, so the chat can offer Continue without reading the reply's words (wish 8571682b).
 */
export type MeasuredTurn<T> = { value: T; traceId: string; budgetEnd: BudgetEnd | null }

/** Run one reply in its trace (the caller made the id, so work started before the turn shares it). */
export async function runMeasuredTurn<T>(traceId: string, fn: () => Promise<T>): Promise<MeasuredTurn<T>> {
  if (!traceId) throw new Error('A reply runs in a trace; no trace id was given.')
  return runWithTrace(traceId, async () => {
    const value = await fn()
    const trace = captureTrace()
    if (!trace) throw new Error(`reply trace ${traceId} is gone right after its turn`)
    return { value, traceId, budgetEnd: questionEndOf(trace) }
  })
}

/**
 * The part a reply's answer turns go to: rows of the agent's own turn task that no tool made.
 * Its key is that task id.
 */
export const REPLY_ANSWER_TASK = 'assistant.turn'

/**
 * The key of background rows that name no task (rows before task tracking, or a call site that
 * names none): the AI usage overview's own key for them, so both read the same.
 */
export const REPLY_UNATTRIBUTED_KEY = UNATTRIBUTED_ID

/**
 * Which part a cost-log row belongs to — structure only (the row's own tool and task columns):
 * a row a tool made is that tool's; a row of the agent's own turn is the answer; everything else
 * is background work, by its task.
 */
export function replyCostPartOf(row: Pick<TraceCallRow, 'tool' | 'task'>): Pick<ReplyCostPart, 'kind' | 'key'> {
  const tool = row.tool?.trim()
  if (tool) return { kind: 'tool', key: tool }
  if (row.task === REPLY_ANSWER_TASK) return { kind: 'answer', key: REPLY_ANSWER_TASK }
  const task = row.task?.trim()
  return { kind: 'background', key: task ? task : REPLY_UNATTRIBUTED_KEY }
}

/** Sums of 6-place amounts, without float residue (as the overview sums). */
const round = (value: number) => Math.round(value * 1e8) / 1e8

function amount(value: string, what: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw new Error(`A reply's cost-log ${what} is not a non-negative number: ${JSON.stringify(value)}`)
  return n
}

function tokenCount(value: number | null, what: string): number {
  if (value === null) return 0
  if (!Number.isInteger(value) || value < 0) throw new Error(`A reply's cost-log ${what} is not a non-negative integer: ${value}`)
  return value
}

const KIND_ORDER: Record<ReplyCostPart['kind'], number> = { answer: 0, tool: 1, background: 2 }

/**
 * Fold the trace's model calls into the reply's cost: every row lands in exactly one part, the
 * total is the sum of the parts. With billing (hosted eigenInference) each part and the total also
 * carry the invoiced EUR, made the overview's way: invoicedEur(provider USD of the `platform`
 * rows, billing). `settled` says whether work the reply set off is still open.
 */
export function foldReplyCost(rows: readonly TraceCallRow[], billing: AiBilling | null, settled: boolean): ReplyCost {
  type Sum = { kind: ReplyCostPart['kind']; key: string; costUsd: number; platformUsd: number; calls: number }
  const parts = new Map<string, Sum>()
  let tokens = 0
  let platformUsd = 0
  for (const row of rows) {
    const { kind, key } = replyCostPartOf(row)
    const id = `${kind}\u0000${key}`
    let part = parts.get(id)
    if (!part) {
      part = { kind, key, costUsd: 0, platformUsd: 0, calls: 0 }
      parts.set(id, part)
    }
    part.costUsd = round(part.costUsd + amount(row.totalCostUsd, 'total cost'))
    part.calls += 1
    if (row.provider === PLATFORM_AI_ACTIVITY_PROVIDER) {
      const base = amount(row.baseCostUsd, 'provider cost')
      part.platformUsd = round(part.platformUsd + base)
      platformUsd = round(platformUsd + base)
    }
    tokens += tokenCount(row.promptTokens, 'prompt tokens') + tokenCount(row.completionTokens, 'completion tokens')
  }
  const folded = [...parts.values()].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.costUsd - a.costUsd || a.key.localeCompare(b.key),
  )
  const calls = folded.reduce((n, p) => n + p.calls, 0)
  if (calls !== rows.length) {
    throw new Error(`A reply's cost parts hold ${calls} model calls, but the trace has ${rows.length}.`)
  }
  return {
    costUsd: folded.reduce((sum, p) => round(sum + p.costUsd), 0),
    tokens,
    modelCalls: rows.length,
    ...(billing ? { invoicedEur: invoicedEur(platformUsd, billing) } : {}),
    settled,
    parts: folded.map((p) => ({
      kind: p.kind,
      key: p.key,
      costUsd: p.costUsd,
      ...(billing ? { invoicedEur: invoicedEur(p.platformUsd, billing) } : {}),
      calls: p.calls,
    })),
  }
}

/** Where the trace's rows and its open work in the database come from (live: readTraceCostLive). */
export type ReplyCostSource = (traceId: string) => Promise<TraceCostRead>

/**
 * The reply's cost as of now: its trace's rows folded, settled only when nothing it set off is
 * still open — neither in this process (trackTraceWork) nor in the database (jobs, enrichment,
 * intake passes).
 */
export async function readReplyCost(source: ReplyCostSource, traceId: string, billing: AiBilling | null): Promise<ReplyCost> {
  const { rows, workPending } = await source(traceId)
  const settled = openTraceWork(traceId) === 0 && !workPending
  return foldReplyCost(rows, billing, settled)
}

/** The live read with this process's billing (EE_AI_BILLING_*; a partial set fails loud). */
export function readLiveReplyCost(traceId: string): Promise<ReplyCost> {
  return readReplyCost(readTraceCostLive, traceId, aiBillingFromEnv())
}
