import type postgres from 'postgres'
import type { AiUsageRow } from '$lib/ai-usage/overview'
import { EIGEN_INFERENCE } from '$lib/ai/eigen-inference'
import type { AiCall, AiCallsFilter, AiUsagePort } from '$lib/kernel/ai-usage-tools'
import { ACTIVITY_PAGE_LLM_PROVIDERS, PLATFORM_AI_ACTIVITY_PROVIDER } from '$lib/server/activity/gateway-providers'
import type { FleetAiUsageDay } from '$lib/server/fleet/ai-usage'
import { createAdminSql } from '$lib/server/job-queue/admin-db'
import { aiBillingFromEnv } from './billing-env'

/**
 * The company-wide read behind settings.ai_usage_overview. activity_call_log is row-level
 * secured per person, so this reads on the admin connection (like Settings → Export); who may
 * see the result is the tool's permission. Only amounts and names leave: never a row's context.
 */

type Group = {
  userId: string
  name: string
  email: string
  userKind: string
  task: string | null
  model: string | null
  day: string
  costUsd: string
  calls: number
  promptTokens: string
  completionTokens: string
  cachedTokens: string
  eigenInferenceUsd: string
  /** The call ran on eigenInference (provider platform). */
  onEigenInference: boolean
}

/**
 * The model column as the company reads it (wish 60bd7be2): a call on eigenInference names no
 * model, it ran on eigenInference; a call on the company's own key keeps its model.
 */
export function usageModelLabel(model: string | null, onEigenInference: boolean): string | null {
  return onEigenInference ? EIGEN_INFERENCE : model
}

function amount(value: string | number, what: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw new Error(`activity_call_log ${what} is not a non-negative number: ${value}`)
  return n
}

/** The UTC day after `date` (YYYY-MM-DD). */
function dayAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

/** A connection that row-level security still filters would show one person's rows as the company's. */
async function assertReadsEveryRow(sql: postgres.Sql | postgres.TransactionSql, reader: string): Promise<void> {
  const [security] = await sql<{ active: boolean }[]>`SELECT row_security_active('activity_call_log') AS active`
  if (security?.active !== false) {
    throw new Error(
      `${reader} needs a database connection that reads every row of activity_call_log (DATABASE_ADMIN_URL); this one is limited by row-level security.`,
    )
  }
}

export async function readAiUsageRows(
  sql: postgres.Sql | postgres.TransactionSql,
  period: { from: string | null; to: string | null },
): Promise<AiUsageRow[]> {
  await assertReadsEveryRow(sql, 'The AI usage overview')
  const since = period.from === null ? sql`` : sql`AND a.created_at >= ${period.from}::timestamp`
  const before = period.to === null ? sql`` : sql`AND a.created_at < ${dayAfter(period.to)}::timestamp`
  const groups = await sql<Group[]>`
    SELECT
      a.user_id AS "userId",
      u.name,
      u.email,
      u.kind AS "userKind",
      a.task,
      a.model,
      to_char(a.created_at, 'YYYY-MM-DD') AS day,
      COALESCE(SUM(a.total_cost_usd::numeric), 0)::text AS "costUsd",
      COUNT(*)::int AS calls,
      COALESCE(SUM(a.prompt_tokens), 0)::text AS "promptTokens",
      COALESCE(SUM(a.completion_tokens), 0)::text AS "completionTokens",
      COALESCE(SUM(a.cached_tokens), 0)::text AS "cachedTokens",
      COALESCE(SUM(a.base_cost_usd::numeric) FILTER (WHERE a.provider = ${PLATFORM_AI_ACTIVITY_PROVIDER}), 0)::text AS "eigenInferenceUsd",
      (a.provider = ${PLATFORM_AI_ACTIVITY_PROVIDER}) AS "onEigenInference"
    FROM activity_call_log a
    JOIN "user" u ON u.id = a.user_id
    WHERE a.provider IN ${sql([...ACTIVITY_PAGE_LLM_PROVIDERS])}
      ${since}
      ${before}
    GROUP BY a.user_id, u.name, u.email, u.kind, a.task, a.model, to_char(a.created_at, 'YYYY-MM-DD'), a.provider
  `
  return groups.map((g) => ({
    userId: g.userId,
    name: g.name.trim() === '' ? g.email : g.name,
    kind: g.userKind === 'coworker' ? 'coworker' : 'person',
    task: g.task,
    model: usageModelLabel(g.model, g.onEigenInference),
    day: g.day,
    costUsd: amount(g.costUsd, 'cost'),
    calls: g.calls,
    promptTokens: amount(g.promptTokens, 'prompt tokens'),
    completionTokens: amount(g.completionTokens, 'completion tokens'),
    cachedTokens: amount(g.cachedTokens, 'cached tokens'),
    eigenInferenceUsd: amount(g.eigenInferenceUsd, 'eigenInference base cost'),
  }))
}

/** Provider USD (base_cost_usd) of every eigenInference call of the company since a moment (the monthly limit's count). */
export async function readEigenInferenceUsdSince(sql: postgres.Sql | postgres.TransactionSql, since: Date): Promise<number> {
  await assertReadsEveryRow(sql, 'The monthly AI limit')
  const [row] = await sql<{ usd: string }[]>`
    SELECT COALESCE(SUM(a.base_cost_usd::numeric), 0)::text AS usd
    FROM activity_call_log a
    WHERE a.provider = ${PLATFORM_AI_ACTIVITY_PROVIDER}
      AND a.created_at >= ${since.toISOString()}::timestamp
  `
  return amount(row!.usd, 'eigenInference base cost')
}

/**
 * The error of a logged attempt, without its input: log-call.ts stores `input=<…> | error=<…>`
 * (or `error=<…>` alone), cut at 300 characters. The input part never leaves (it can hold a
 * transcript or a message); an error the cut removed is null.
 */
export function attemptError(context: string | null): string | null {
  if (context === null) return null
  if (context.startsWith('error=')) return context.slice('error='.length)
  const marker = ' | error='
  const at = context.lastIndexOf(marker)
  return at === -1 ? null : context.slice(at + marker.length)
}

type CallRow = {
  at: string
  userId: string
  name: string
  email: string
  task: string | null
  model: string | null
  operation: string
  attempt: number | null
  outcome: string | null
  durationMs: number | null
  costUsd: string
  context: string | null
  onEigenInference: boolean
  traceId: string | null
  promptTokens: number | null
  completionTokens: number | null
  cachedTokens: number | null
}

const OUTCOMES = new Set(['ok', 'error', 'cut_short'])

/** The company's model-call attempts behind settings.ai_calls, newest first. */
export async function readAiCalls(sql: postgres.Sql | postgres.TransactionSql, filter: AiCallsFilter): Promise<AiCall[]> {
  await assertReadsEveryRow(sql, 'The model-call log')
  const rows = await sql<CallRow[]>`
    SELECT
      to_char(a.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
      a.user_id AS "userId",
      u.name,
      u.email,
      a.task,
      a.model,
      a.operation,
      a.attempt,
      a.outcome,
      a.duration_ms AS "durationMs",
      a.total_cost_usd AS "costUsd",
      a.context,
      (a.provider = ${PLATFORM_AI_ACTIVITY_PROVIDER}) AS "onEigenInference",
      a.group_id::text AS "traceId",
      a.prompt_tokens AS "promptTokens",
      a.completion_tokens AS "completionTokens",
      a.cached_tokens AS "cachedTokens"
    FROM activity_call_log a
    JOIN "user" u ON u.id = a.user_id
    WHERE a.provider IN ${sql([...ACTIVITY_PAGE_LLM_PROVIDERS])}
      ${filter.since === null ? sql`` : sql`AND a.created_at >= (${filter.since}::timestamptz AT TIME ZONE 'UTC')`}
      ${filter.until === null ? sql`` : sql`AND a.created_at <= (${filter.until}::timestamptz AT TIME ZONE 'UTC')`}
      ${filter.task === null ? sql`` : sql`AND a.task = ${filter.task}`}
      ${filter.outcome === null ? sql`` : sql`AND a.outcome = ${filter.outcome}`}
      ${filter.userId === null ? sql`` : sql`AND a.user_id = ${filter.userId}`}
      ${filter.traceId === null ? sql`` : sql`AND a.group_id = ${filter.traceId}::uuid`}
    ORDER BY a.created_at DESC
    LIMIT ${filter.limit}
  `
  return rows.map((r) => {
    if (r.outcome !== null && !OUTCOMES.has(r.outcome)) {
      throw new Error(`activity_call_log outcome is not one of ok · error · cut_short: ${r.outcome}`)
    }
    return {
      at: r.at,
      userId: r.userId,
      name: r.name.trim() === '' ? r.email : r.name,
      task: r.task,
      model: usageModelLabel(r.model, r.onEigenInference),
      operation: r.operation,
      attempt: r.attempt,
      outcome: r.outcome as AiCall['outcome'],
      durationMs: r.durationMs,
      costUsd: amount(r.costUsd, 'cost'),
      error: r.outcome === 'ok' ? null : attemptError(r.context),
      traceId: r.traceId,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens,
      cachedTokens: r.cachedTokens,
    }
  })
}

export const liveAiUsagePort: AiUsagePort = {
  billing: async () => aiBillingFromEnv(),
  async calls(filter) {
    const sql = createAdminSql(1)
    try {
      return await readAiCalls(sql, filter)
    } finally {
      await sql.end()
    }
  },
  async rows(period) {
    const sql = createAdminSql(1)
    try {
      return await readAiUsageRows(sql, period)
    } finally {
      await sql.end()
    }
  },
}

type FleetGroup = {
  day: string
  task: string | null
  model: string | null
  calls: number
  promptTokens: string
  completionTokens: string
  cachedTokens: string
  costUsd: string
}

/**
 * The company's eigenInference usage for the hosting (fleet feature `aiUsage`, GET
 * /api/fleet/ai-usage): calls on provider `platform` only — what the hosting pays the provider
 * for; a company's own key (BYOK) is not the hosting's — grouped by UTC day × task × model from
 * `from` through today. Cost is the provider-reported `base_cost_usd`: the hosting applies its
 * own markup, so the box's `markup_usd` / `total_cost_usd` never reach the invoice.
 */
export async function readFleetAiUsage(sql: postgres.Sql | postgres.TransactionSql, from: string): Promise<FleetAiUsageDay[]> {
  await assertReadsEveryRow(sql, 'The fleet AI usage report')
  const groups = await sql<FleetGroup[]>`
    SELECT
      to_char(a.created_at, 'YYYY-MM-DD') AS day,
      a.task,
      a.model,
      COUNT(*)::int AS calls,
      COALESCE(SUM(a.prompt_tokens), 0)::text AS "promptTokens",
      COALESCE(SUM(a.completion_tokens), 0)::text AS "completionTokens",
      COALESCE(SUM(a.cached_tokens), 0)::text AS "cachedTokens",
      COALESCE(SUM(a.base_cost_usd::numeric), 0)::text AS "costUsd"
    FROM activity_call_log a
    WHERE a.provider = ${PLATFORM_AI_ACTIVITY_PROVIDER}
      AND a.created_at >= ${from}::timestamp
    GROUP BY to_char(a.created_at, 'YYYY-MM-DD'), a.task, a.model
    ORDER BY day, a.task NULLS LAST, a.model NULLS LAST
  `
  return groups.map((g) => ({
    day: g.day,
    task: g.task,
    model: g.model,
    calls: g.calls,
    promptTokens: amount(g.promptTokens, 'prompt tokens'),
    completionTokens: amount(g.completionTokens, 'completion tokens'),
    cachedTokens: amount(g.cachedTokens, 'cached tokens'),
    costUsd: amount(g.costUsd, 'base cost'),
  }))
}

export async function liveFleetAiUsage(from: string): Promise<FleetAiUsageDay[]> {
  const sql = createAdminSql(1)
  try {
    return await readFleetAiUsage(sql, from)
  } finally {
    await sql.end()
  }
}
