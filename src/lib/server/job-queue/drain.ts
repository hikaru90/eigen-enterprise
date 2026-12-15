import { runWithTrace } from '$lib/server/activity/trace-context'
import { JOB_CAUSE_TRACE_KEY } from './enqueue'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { withDbUser } from '$lib/server/db'
import { userJobQueue, type UserJobQueue, type UserJobType } from '$lib/server/db/schema'

type RawUserJobQueueRow = {
  id: string
  user_id: string
  job_type: string
  status: string
  payload: Record<string, unknown> | null
  run_after: Date
  dedupe_key: string | null
  attempt_count: number
  max_attempts: number
  last_error: string | null
  heartbeat_run_id: string | null
  created_at: Date
  updated_at: Date
  started_at: Date | null
  finished_at: Date | null
}

function mapJobRow(row: RawUserJobQueueRow): UserJobQueue {
  return {
    id: row.id,
    userId: row.user_id,
    jobType: row.job_type as UserJobQueue['jobType'],
    status: row.status as UserJobQueue['status'],
    payload: row.payload ?? {},
    runAfter: row.run_after,
    dedupeKey: row.dedupe_key,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    lastError: row.last_error,
    heartbeatRunId: row.heartbeat_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }
}
import {
  WebhookDeliveryError,
  processWebhookDeliveryJob,
  markWebhookDeliveryFailed,
  disableConnectedAgent,
  loadWebhookDeliveryAgentId,
} from '$lib/server/agents/deliver'
import { processOnboardingGroundingPushJob } from '$lib/server/grounding/onboarding-welcome-push'
import { markOvernightJobActive, markOvernightJobInactive } from './active-overnight-jobs'
import { createAdminSql } from './admin-db'
import {
  CALENDAR_MAIL_PROPOSAL_JOB,
  COMPANY_EXPORT_JOB,
  COMPANY_IMPORT_JOB,
  COMPANY_IMPORT_REEMBED_JOB,
  DRIVE_MEMORY_REINDEX_JOB,
  EMAIL_MAIL_SPAM_JOB,
  EMAIL_MAIL_TRIAGE_JOB,
  INTERACTIONS_BACKFILL_JOB,
  JOB_QUEUE_BATCH_LIMIT,
  MODULE_HUB_SUMMARY_JOB,
  ONBOARDING_GROUNDING_PUSH_JOB,
  OVERNIGHT_CONSOLIDATION_JOB,
  WEBHOOK_DELIVERY_JOB,
} from './constants'
import { processOvernightConsolidationJob } from './process-overnight'

type ClaimedJob = UserJobQueue

async function claimDueJobs(input: {
  limit: number
  userId?: string
  /** When true, only claim jobs for production tenants (excludes eval/e2e harness rows). */
  productionOnly?: boolean
}): Promise<ClaimedJob[]> {
  const sql = createAdminSql(1)
  try {
    return sql.begin(async (tx) => {
      const rawRows = input.userId
        ? await tx<RawUserJobQueueRow[]>`
					SELECT *
					FROM user_job_queue
					WHERE status = 'pending'
						AND run_after <= now()
						AND user_id = ${input.userId}
					ORDER BY run_after
					LIMIT ${input.limit}
					FOR UPDATE SKIP LOCKED
				`
        : input.productionOnly
          ? await tx<RawUserJobQueueRow[]>`
						SELECT q.*
						FROM user_job_queue q
						INNER JOIN "user" u ON u.id = q.user_id
						WHERE q.status = 'pending'
							AND q.run_after <= now()
							AND u.account_kind = 'production'
						ORDER BY q.run_after
						LIMIT ${input.limit}
						FOR UPDATE OF q SKIP LOCKED
					`
          : await tx<RawUserJobQueueRow[]>`
						SELECT *
						FROM user_job_queue
						WHERE status = 'pending'
							AND run_after <= now()
						ORDER BY run_after
						LIMIT ${input.limit}
						FOR UPDATE SKIP LOCKED
					`

      const rows = rawRows.map(mapJobRow)

      for (const row of rows) {
        await tx`
					UPDATE user_job_queue
					SET status = 'running',
						started_at = now(),
						attempt_count = attempt_count + 1,
						updated_at = now()
					WHERE id = ${row.id}
				`
      }

      return rows.map((row) => ({
        ...row,
        status: 'running' as const,
        attemptCount: row.attemptCount + 1,
      }))
    })
  } finally {
    await sql.end()
  }
}

async function finishJob(
  jobId: string,
  status: 'completed' | 'failed' | 'cancelled',
  lastError?: string | null,
): Promise<void> {
  const sql = createAdminSql(1)
  try {
    const db = drizzle(sql, { schema: { userJobQueue } })
    await db
      .update(userJobQueue)
      .set({
        status,
        lastError: lastError ?? null,
        finishedAt: new Date(),
      })
      .where(eq(userJobQueue.id, jobId))
  } finally {
    await sql.end()
  }
}

async function requeueJob(job: ClaimedJob, lastError: string): Promise<void> {
  const sql = createAdminSql(1)
  try {
    const db = drizzle(sql, { schema: { userJobQueue } })
    const terminal = job.attemptCount >= job.maxAttempts
    const backoffMs = Math.min(300_000, 1000 * 2 ** Math.max(0, job.attemptCount - 1))
    const runAfter = terminal ? job.runAfter : new Date(Date.now() + backoffMs)
    await db
      .update(userJobQueue)
      .set({
        status: terminal ? 'failed' : 'pending',
        lastError,
        runAfter,
        finishedAt: terminal ? new Date() : null,
        startedAt: terminal ? job.startedAt : null,
      })
      .where(eq(userJobQueue.id, job.id))
  } finally {
    await sql.end()
  }
}

/**
 * The trace a job runs under, and the job as its handler sees it: the cause is the queue's own
 * bookkeeping (enqueueUserJob), so it is taken out of the payload — handlers (and modules, whose
 * job payloads cross the eem protocol) get exactly the payload their caller queued.
 */
export function jobTrace(job: ClaimedJob): { trace: string; job: ClaimedJob } {
  const { [JOB_CAUSE_TRACE_KEY]: cause, ...payload } = job.payload
  if (cause === undefined) return { trace: job.id, job }
  if (typeof cause !== 'string' || cause.trim() === '') {
    throw new Error(`job ${job.id} carries a malformed ${JOB_CAUSE_TRACE_KEY} (${JSON.stringify(cause)})`)
  }
  return { trace: cause, job: { ...job, payload } }
}

async function dispatchJob(job: ClaimedJob): Promise<void> {
  switch (job.jobType as UserJobType) {
    case OVERNIGHT_CONSOLIDATION_JOB:
      markOvernightJobActive(job.id)
      try {
        await processOvernightConsolidationJob(job)
      } finally {
        markOvernightJobInactive(job.id)
      }
      return
    case WEBHOOK_DELIVERY_JOB:
      await processWebhookDeliveryJob(job)
      return
    case ONBOARDING_GROUNDING_PUSH_JOB:
      await processOnboardingGroundingPushJob(job.userId)
      return
    case CALENDAR_MAIL_PROPOSAL_JOB: {
      // Calendar is loaded from its bundle; its start() provides this handler, which skips itself
      // while Calendar is switched off (owner, 2026-11-12).
      const { runModuleJob } = await import('./module-jobs')
      await runModuleJob(job)
      return
    }
    case EMAIL_MAIL_TRIAGE_JOB: {
      const { processMailTriageJob } = await import('../../core-modules/email/inbox/triage-live')
      await processMailTriageJob(job)
      return
    }
    case EMAIL_MAIL_SPAM_JOB: {
      const { processMailSpamJob } = await import('../../core-modules/email/inbox/arrival-live')
      await processMailSpamJob(job)
      return
    }
    case INTERACTIONS_BACKFILL_JOB: {
      const { processInteractionsBackfillJob } = await import('$lib/server/interactions/live')
      await processInteractionsBackfillJob(job)
      return
    }
    case COMPANY_EXPORT_JOB: {
      const { processCompanyExportJob } = await import('$lib/server/export/company/live')
      await processCompanyExportJob(job)
      return
    }
    case COMPANY_IMPORT_JOB: {
      const { processCompanyImportJob } = await import('$lib/server/import/company/live')
      await processCompanyImportJob(job)
      return
    }
    case COMPANY_IMPORT_REEMBED_JOB: {
      const { processCompanyImportReembedJob } = await import('$lib/server/import/company/live')
      await processCompanyImportReembedJob(job)
      return
    }
    case DRIVE_MEMORY_REINDEX_JOB:
    case MODULE_HUB_SUMMARY_JOB: {
      // Loaded from their bundles (Drive, the module hub); each one's start() provides its handler.
      const { runModuleJob } = await import('./module-jobs')
      await runModuleJob(job)
      return
    }
    default:
      throw new Error(`Unknown job type: ${job.jobType}`)
  }
}

export type DrainUserJobQueueResult = {
  claimed: number
  completed: number
  failed: number
}

/** Global ticker drains production tenants only; explicit user drains allow harness manual runs. */
export function defaultProductionOnlyForDrain(input?: {
  userId?: string
  productionOnly?: boolean
}): boolean {
  return input?.productionOnly ?? input?.userId === undefined
}

export async function drainUserJobQueue(input?: {
  userId?: string
  limit?: number
  /** Default: true for global drain, false when draining a specific user (manual run). */
  productionOnly?: boolean
}): Promise<DrainUserJobQueueResult> {
  const limit = input?.limit ?? JOB_QUEUE_BATCH_LIMIT
  const productionOnly = defaultProductionOnlyForDrain(input)
  const jobs = await claimDueJobs({ limit, userId: input?.userId, productionOnly })

  let completed = 0
  let failed = 0

  for (const job of jobs) {
    try {
      // Webhook decrypt + onboarding grounding use getDb(); overnight scopes
      // itself too — nested withDbUser is fine. Without this ALS, background
      // drain throws "getDb() was called outside an active request".
      // Each job is one run: its model calls and tool calls share one trace (traces T0) — the
      // trace of the reply (or other run) that queued it when it recorded one, so its cost lands
      // on that cause (plan/reply-cost-complete.md); else the job's own id.
      const { trace, job: dispatched } = jobTrace(job)
      await withDbUser(job.userId, () => runWithTrace(trace, () => dispatchJob(dispatched)))
      await finishJob(job.id, 'completed')
      completed += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[job-queue] job failed', {
        jobId: job.id,
        userId: job.userId,
        jobType: job.jobType,
        message,
      })

      if (job.jobType === WEBHOOK_DELIVERY_JOB) {
        const deliveryId = typeof job.payload.deliveryId === 'string' ? job.payload.deliveryId : ''
        const terminal = job.attemptCount >= job.maxAttempts
        if (deliveryId) {
          await markWebhookDeliveryFailed({
            deliveryId,
            attemptCount: job.attemptCount,
            httpStatus: err instanceof WebhookDeliveryError ? err.options?.httpStatus : undefined,
            lastError: message,
            terminal,
          })
        }
        if (err instanceof WebhookDeliveryError && err.options?.permanent && deliveryId) {
          const ctx = await loadWebhookDeliveryAgentId(deliveryId)
          if (ctx) {
            await disableConnectedAgent(ctx.agentId)
          }
        }
      }

      await requeueJob(job, message)
      if (job.attemptCount >= job.maxAttempts) {
        failed += 1
      }
    }
  }

  return { claimed: jobs.length, completed, failed }
}
