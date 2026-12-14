import { and, eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { user, userJobQueue, type UserJobType } from '$lib/server/db/schema'
import { getCurrentTraceGroupId } from '$lib/server/activity/trace-context'
import { createAdminSql } from './admin-db'

/**
 * The payload key a queued job carries its cause in (plan/reply-cost-complete.md): the trace of
 * the reply (or other run) that queued it. The drain runs the job under it, so the job's model
 * calls land on that reply's cost; the reply's cost reader counts pending/running jobs with this
 * key as work still open. Queue bookkeeping only — the drain strips it before the handler runs.
 */
export const JOB_CAUSE_TRACE_KEY = 'causeTraceId'

export type EnqueueUserJobInput = {
  userId: string
  jobType: UserJobType
  runAfter: Date
  dedupeKey?: string | null
  payload?: Record<string, unknown>
  maxAttempts?: number
}

export type EnqueueUserJobResult =
  { enqueued: true; jobId: string } | { enqueued: false; reason: 'duplicate' }

/**
 * Queue one job for a person. Queued inside a trace, the job records it as its cause.
 *
 * Dedupe stays what it was — the identity of the work (one webhook delivery per event, one
 * triage per mail, one export per request): splitting it by cause would run that work twice.
 * A duplicate adds no work, so it adds no cost to the reply that asked again; the work belongs
 * to the cause that queued it first, which pays for it and sees it as open. No reply ever pays
 * for a job another reply queued.
 */
export async function enqueueUserJob(input: EnqueueUserJobInput): Promise<EnqueueUserJobResult> {
  const payload = withCause(input.payload ?? {})
  const sql = createAdminSql(1)
  try {
    const db = drizzle(sql, { schema: { userJobQueue } })

    if (input.dedupeKey) {
      const existing = await db
        .select({ id: userJobQueue.id })
        .from(userJobQueue)
        .where(
          and(
            eq(userJobQueue.userId, input.userId),
            eq(userJobQueue.dedupeKey, input.dedupeKey),
            inArray(userJobQueue.status, ['pending', 'running']),
          ),
        )
        .limit(1)
      if (existing.length > 0) {
        return { enqueued: false, reason: 'duplicate' }
      }
    }

    const [row] = await db
      .insert(userJobQueue)
      .values({
        userId: input.userId,
        jobType: input.jobType,
        status: 'pending',
        runAfter: input.runAfter,
        dedupeKey: input.dedupeKey ?? null,
        payload,
        maxAttempts: input.maxAttempts ?? 3,
      })
      .returning({ id: userJobQueue.id })

    if (!row) {
      throw new Error('Failed to enqueue user job')
    }
    return { enqueued: true, jobId: row.id }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (
      message.includes('user_job_queue_active_dedupe_uidx') ||
      message.includes('duplicate key')
    ) {
      return { enqueued: false, reason: 'duplicate' }
    }
    throw err
  } finally {
    await sql.end()
  }
}

/** The payload with the current trace recorded as the job's cause (an explicit one is kept as given). */
export function withCause(payload: Record<string, unknown>): Record<string, unknown> {
  if (Object.hasOwn(payload, JOB_CAUSE_TRACE_KEY)) return payload
  const cause = getCurrentTraceGroupId()
  return cause === undefined ? payload : { ...payload, [JOB_CAUSE_TRACE_KEY]: cause }
}

export async function listAllUserIds(): Promise<string[]> {
  const sql = createAdminSql(1)
  try {
    const db = drizzle(sql, { schema: { user } })
    const rows = await db.select({ id: user.id }).from(user)
    return rows.map((r) => r.id)
  } finally {
    await sql.end()
  }
}

/** Production tenants only — excludes eval, LongMemEval, and e2e harness rows. */
export async function listProductionUserIds(): Promise<string[]> {
  const sql = createAdminSql(1)
  try {
    const db = drizzle(sql, { schema: { user } })
    const rows = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.accountKind, 'production'))
    return rows.map((r) => r.id)
  } finally {
    await sql.end()
  }
}

export function hasActiveJobForUser(userId: string, jobType: UserJobType): Promise<boolean> {
  const sql = createAdminSql(1)
  return (async () => {
    try {
      const db = drizzle(sql, { schema: { userJobQueue } })
      const rows = await db
        .select({ id: userJobQueue.id })
        .from(userJobQueue)
        .where(
          and(
            eq(userJobQueue.userId, userId),
            eq(userJobQueue.jobType, jobType),
            inArray(userJobQueue.status, ['pending', 'running']),
          ),
        )
        .limit(1)
      return rows.length > 0
    } finally {
      await sql.end()
    }
  })()
}
