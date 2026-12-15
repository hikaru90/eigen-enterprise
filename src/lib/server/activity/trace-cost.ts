import type postgres from 'postgres'
import { BRAIN_MAX_ATTEMPTS } from '$lib/server/brain/intake/store'
import { and, eq } from 'drizzle-orm'
import { totalCostUsdToCredits } from '$lib/pricing/credits'
import type { AppDatabase } from '$lib/server/db'
import { activityCallLog } from '$lib/server/db/schema'
import { createAdminSql } from '$lib/server/job-queue/admin-db'
import { ACTIVITY_PAGE_LLM_PROVIDERS } from './gateway-providers'

export type ActivityCostRow = {
  operation: string
  baseCostUsd: string
  markupUsd: string
  totalCostUsd: string
  durationMs: number | null
}

export type OperationCostStats = {
  count: number
  totalUsd: string
  totalMs: number
}

export type ActivityCostAggregate = {
  totalUsd: string
  totalCredits: number
  totalMs: number
  callCount: number
  byOperation: Record<string, OperationCostStats>
}

function fmtUsd(n: number): string {
  return Number.isFinite(n) && n >= 0 ? n.toFixed(6) : '0.000000'
}

/** Pure aggregation for unit tests and DB loaders. */
export function aggregateActivityCostFromRows(rows: ActivityCostRow[]): ActivityCostAggregate {
  let usdSum = 0
  let msSum = 0
  const byOperation: Record<string, OperationCostStats> = {}

  for (const row of rows) {
    const parsed = Number(row.totalCostUsd)
    const usd = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
    const ms = typeof row.durationMs === 'number' && row.durationMs >= 0 ? row.durationMs : 0
    const op = row.operation?.trim() || 'unknown'

    usdSum += usd
    msSum += ms

    const cur = byOperation[op] ?? { count: 0, totalUsd: '0.000000', totalMs: 0 }
    cur.count += 1
    cur.totalMs += ms
    cur.totalUsd = fmtUsd(Number(cur.totalUsd) + usd)
    byOperation[op] = cur
  }

  return {
    totalUsd: fmtUsd(usdSum),
    totalCredits: totalCostUsdToCredits(fmtUsd(usdSum)),
    totalMs: msSum,
    callCount: rows.length,
    byOperation,
  }
}

/** Sum gateway cost and latency for all activity rows in a trace group. */
export async function aggregateActivityCostByGroupId(
  db: AppDatabase,
  userId: string,
  groupId: string,
): Promise<ActivityCostAggregate> {
  const rows = await db
    .select({
      operation: activityCallLog.operation,
      baseCostUsd: activityCallLog.baseCostUsd,
      markupUsd: activityCallLog.markupUsd,
      totalCostUsd: activityCallLog.totalCostUsd,
      durationMs: activityCallLog.durationMs,
    })
    .from(activityCallLog)
    .where(and(eq(activityCallLog.userId, userId), eq(activityCallLog.groupId, groupId)))

  return aggregateActivityCostFromRows(rows)
}

/** Sum all gateway activity cost for a tenant (harness spend snapshots). */
export async function aggregateUserActivityCost(
  db: AppDatabase,
  userId: string,
): Promise<ActivityCostAggregate> {
  const rows = await db
    .select({
      operation: activityCallLog.operation,
      baseCostUsd: activityCallLog.baseCostUsd,
      markupUsd: activityCallLog.markupUsd,
      totalCostUsd: activityCallLog.totalCostUsd,
      durationMs: activityCallLog.durationMs,
    })
    .from(activityCallLog)
    .where(eq(activityCallLog.userId, userId))

  return aggregateActivityCostFromRows(rows)
}

/**
 * One model call a trace caused, as a reply's cost reads it (src/lib/server/chat/reply-cost.ts):
 * the tool that made it, its task, and its amounts. Only model calls — the providers the AI usage
 * overview counts (ACTIVITY_PAGE_LLM_PROVIDERS); the agent loop's zero-cost tool markers and the
 * graph's query rows are no model calls and never part of a cost.
 */
export type TraceCallRow = {
  tool: string | null
  task: string | null
  provider: string
  /** activity_call_log.total_cost_usd: what the gateway logged (USD). */
  totalCostUsd: string
  /** activity_call_log.base_cost_usd: the provider-reported USD (the invoiced € is made from it on eigenInference). */
  baseCostUsd: string
  promptTokens: number | null
  completionTokens: number | null
}

/** What a trace caused so far, and whether work it set off is still queued or running in the database. */
export type TraceCostRead = { rows: TraceCallRow[]; workPending: boolean }

/**
 * Everyone's rows of the trace: a cost the reply caused shows on it even when another person pays
 * it (the company owner for brain intake), so the read is not filtered by person — the caller
 * checks the reply is the reader's own. activity_call_log is row-level secured per person, so a
 * connection that still filters it would silently show only part of the cost: that fails loud.
 */
export async function readTraceCost(sql: postgres.Sql | postgres.TransactionSql, traceId: string): Promise<TraceCostRead> {
  return { rows: await readTraceCallRows(sql, traceId), workPending: await traceWorkPending(sql, traceId) }
}

/**
 * The trace's model calls so far (everyone's rows, see readTraceCost), without the open-work
 * check: what a question has cost up to now (src/lib/server/agent/question-budget.ts).
 */
export async function readTraceCallRows(sql: postgres.Sql | postgres.TransactionSql, traceId: string): Promise<TraceCallRow[]> {
  const [security] = await sql<{ active: boolean }[]>`SELECT row_security_active('activity_call_log') AS active`
  if (security?.active !== false) {
    throw new Error(
      'A reply\'s cost needs a database connection that reads every row of activity_call_log (DATABASE_ADMIN_URL); this one is limited by row-level security.',
    )
  }
  const rows = await sql<TraceCallRow[]>`
    SELECT
      a.tool,
      a.task,
      a.provider,
      a.total_cost_usd AS "totalCostUsd",
      a.base_cost_usd AS "baseCostUsd",
      a.prompt_tokens AS "promptTokens",
      a.completion_tokens AS "completionTokens"
    FROM activity_call_log a
    WHERE a.group_id = ${traceId}::uuid
      AND a.provider IN ${sql([...ACTIVITY_PAGE_LLM_PROVIDERS])}
  `
  return [...rows]
}

/**
 * Work the trace set off that is still open in the database (plan/reply-cost-complete.md): a
 * queued or running job whose payload names it as cause, a thought it captured whose enrichment
 * is queued or running, or an intake item it reported that a compiler has not passed yet (or failed and will retry).
 * A thought awaiting the person's confirmation is not open work — it waits for a person, not for
 * the machine, and may never run.
 */
export async function traceWorkPending(sql: postgres.Sql | postgres.TransactionSql, traceId: string): Promise<boolean> {
  const [row] = await sql<{ pending: boolean }[]>`
    SELECT (
      EXISTS (
        SELECT 1 FROM user_job_queue j
        WHERE j.status IN ('pending', 'running') AND j.payload->>'causeTraceId' = ${traceId}
      )
      OR EXISTS (
        SELECT 1 FROM thought t
        WHERE t.cause_trace_id = ${traceId}::uuid AND t.enrich_queue_status IN ('pending', 'processing')
      )
      OR EXISTS (
        SELECT 1 FROM brain_item b
        JOIN brain_item_consumer_state s ON s.item_id = b.id
        WHERE b.cause_trace_id = ${traceId}::uuid
          AND (s.status = 'pending' OR (s.status = 'failed' AND s.attempts < ${BRAIN_MAX_ATTEMPTS}))
      )
    ) AS pending
  `
  if (typeof row?.pending !== 'boolean') {
    throw new Error(`The open-work check of trace ${traceId} answered no boolean: ${JSON.stringify(row)}`)
  }
  return row.pending
}

/** The live read on its own admin connection (closed after the read). */
export async function readTraceCostLive(traceId: string): Promise<TraceCostRead> {
  const sql = createAdminSql(1)
  try {
    return await readTraceCost(sql, traceId)
  } finally {
    await sql.end()
  }
}
