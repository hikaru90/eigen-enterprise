import { sql } from 'drizzle-orm'
import type { TraceCursor, TraceSourceName, TraceSourceRow, TraceSourceRows } from '../../../../contracts/sdk/official'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The box's own trace rows for the traces module's view of them (they never leave the server): the
 * core reads its own tables (activity_call_log, kernel_events, coworker_run, user_job_queue) and
 * ee's update journal, and hands the module only the columns a span may use — the module never
 * reads a core table (contracts/sdk/official/box-traces.ts, ctx.traces.read). Moved here from
 * modules/traces/db-store.ts when traces moved onto the SDK.
 */

/** The box's trace tables, read after a cursor (keyset on (time, id)); only the columns a span may use. */
type Raw = Record<string, unknown>
const num = (v: unknown): number | null => (v == null ? null : Number(v))
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)))

export type TraceSourceReader = (source: TraceSourceName, after: TraceCursor, until: Date, limit: number) => Promise<TraceSourceRows>

export function dbTraceSourceReader(db: AppDatabase, upgrades: (after: TraceCursor, until: Date, limit: number) => Promise<Array<TraceSourceRow & { cursor: TraceCursor }>>): TraceSourceReader {
  const rows = async (q: ReturnType<typeof sql>): Promise<Raw[]> => {
    const out = (await db.execute(q)) as unknown
    return (Array.isArray(out) ? out : ((out as { rows?: Raw[] }).rows ?? [])) as Raw[]
  }
  return async (source, after, until, limit) => {
    const a = after.at.toISOString()
    const u = until.toISOString()
    switch (source) {
      case 'llm_call':
        return (
          await rows(sql`
            SELECT id::text, created_at AS at, user_id, group_id::text AS trace_key, task, model, provider, attempt, outcome,
                   prompt_tokens, completion_tokens, base_cost_usd, duration_ms
            FROM activity_call_log
            WHERE task IS NOT NULL AND (created_at, id::text) > (${a}::timestamptz, ${after.id}) AND created_at < ${u}::timestamptz
            ORDER BY created_at, id::text LIMIT ${limit}`)
        ).map((r) => ({
          source: 'llm_call' as const,
          localId: String(r.id),
          userId: (r.user_id as string | null) ?? null,
          traceKey: (r.trace_key as string | null) ?? null,
          at: date(r.at),
          task: (r.task as string | null) ?? null,
          model: (r.model as string | null) ?? null,
          provider: String(r.provider),
          attempt: num(r.attempt),
          outcome: (r.outcome as string | null) ?? null,
          tokensIn: num(r.prompt_tokens),
          tokensOut: num(r.completion_tokens),
          costUsd: num(r.base_cost_usd) ?? 0,
          durationMs: num(r.duration_ms),
          cursor: { at: date(r.at), id: String(r.id) },
        }))
      case 'tool_call':
        return (
          await rows(sql`
            SELECT id::text, ts AS at, principal_id AS user_id, payload->>'traceId' AS trace_key, payload->>'tool' AS tool, payload->>'auditClass' AS audit_class,
                   (payload->>'ok')::boolean AS ok, payload->>'via' AS via, (payload->>'durationMs')::numeric AS duration_ms
            FROM kernel_events
            WHERE type = 'tool.executed' AND (ts, id::text) > (${a}::timestamptz, ${after.id}) AND ts < ${u}::timestamptz
            ORDER BY ts, id::text LIMIT ${limit}`)
        ).map((r) => ({
          source: 'tool_call' as const,
          localId: String(r.id),
          userId: (r.user_id as string | null) ?? null,
          traceKey: (r.trace_key as string | null) ?? null,
          at: date(r.at),
          tool: String(r.tool ?? ''),
          auditClass: String(r.audit_class ?? ''),
          ok: r.ok === true,
          via: (r.via as string | null) ?? null,
          durationMs: num(r.duration_ms),
          cursor: { at: date(r.at), id: String(r.id) },
        }))
      case 'run':
        return (
          await rows(sql`
            SELECT id::text, ended_at AS at, started_at, requested_by_user_id AS user_id, trigger_kind, status, stop_reason, cost_usd
            FROM coworker_run
            WHERE ended_at IS NOT NULL AND (ended_at, id::text) > (${a}::timestamptz, ${after.id}) AND ended_at < ${u}::timestamptz
            ORDER BY ended_at, id::text LIMIT ${limit}`)
        ).map((r) => {
          const ended = date(r.at)
          const started = r.started_at ? date(r.started_at) : ended
          return {
            source: 'run' as const,
            localId: String(r.id),
            userId: (r.user_id as string | null) ?? null,
            traceKey: String(r.id),
            // The span starts when the run started; the cursor is its end.
            at: started,
            triggerKind: String(r.trigger_kind),
            status: String(r.status),
            stopReason: (r.stop_reason as string | null) ?? null,
            costUsd: num(r.cost_usd),
            durationMs: ended.getTime() - started.getTime(),
            cursor: { at: ended, id: String(r.id) },
          }
        })
      case 'job':
        return (
          await rows(sql`
            SELECT id::text, finished_at AS at, started_at, user_id, job_type, status, attempt_count
            FROM user_job_queue
            WHERE finished_at IS NOT NULL AND status IN ('completed', 'failed')
              AND (finished_at, id::text) > (${a}::timestamp, ${after.id}) AND finished_at < ${u}::timestamp
            ORDER BY finished_at, id::text LIMIT ${limit}`)
        ).map((r) => {
          const ended = date(r.at)
          const started = r.started_at ? date(r.started_at) : ended
          return {
            source: 'job' as const,
            localId: String(r.id),
            userId: (r.user_id as string | null) ?? null,
            traceKey: String(r.id),
            at: started,
            jobType: String(r.job_type),
            ok: r.status === 'completed',
            attempt: Number(r.attempt_count ?? 1),
            durationMs: ended.getTime() - started.getTime(),
            cursor: { at: ended, id: String(r.id) },
          }
        })
      case 'module_run':
        return (
          await rows(sql`
            SELECT id::text, ts AS at
            FROM kernel_events
            WHERE type = 'module.failed' AND (ts, id::text) > (${a}::timestamptz, ${after.id}) AND ts < ${u}::timestamptz
            ORDER BY ts, id::text LIMIT ${limit}`)
        ).map((r) => ({
          source: 'module_run' as const,
          localId: String(r.id),
          userId: null,
          traceKey: null,
          at: date(r.at),
          cursor: { at: date(r.at), id: String(r.id) },
        }))
      case 'upgrade':
        return upgrades(after, until, limit)
    }
  }
}
