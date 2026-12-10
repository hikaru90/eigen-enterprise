import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import { mailJobs, mailQueueState } from '$lib/server/db/email.schema'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { MARKETING_SOURCES } from '../status'
import {
  ANALYTICS_METRICS,
  fillSeries,
  periodStart,
  reputationMetrics,
  zeroCounts,
  type AnalyticsMetric,
  type EmailTimeSeries,
  type MailKindFilter,
  type MetricCounts,
  type ReputationMetrics,
} from './series'

/**
 * Mail analytics (Owlery's dashboard-service) and the email queue's status (Owlery's worker-status-service),
 * read straight from the sent-mail log: Owlery kept daily counters (daily_email_usages, cumulated_metrics);
 * here every count comes from mail_message_events (the first entry of each status per message) and the
 * reputation ledger, so there is no second bookkeeping to drift. Split by kind of mail (marketing =
 * MARKETING_SOURCES, the rest transactional) and by sender address or domain.
 */

export type AnalyticsFilter = {
  kind?: MailKindFilter
  /** One from-address (exact, case-insensitive). */
  sender?: string
  /** Every from-address on this domain. */
  domain?: string
}

export type SenderBreakdownRow = { sender: string } & MetricCounts

/** Owlery's worker statuses; `stopped` has no counterpart (the queue runs inside the app: pausing is the off switch). */
export type QueueRunState = 'running' | 'paused' | 'offline'

export type QueueStatus = {
  status: QueueRunState
  alive: boolean
  paused: boolean
  pausedBy: string | null
  pausedAt: string | null
  /** The last background tick (the heartbeat), and the process that ran it. */
  lastTickAt: string | null
  lastTickPid: number | null
  staleMs: number
  totals: { pending: number; running: number; failed: number }
  queues: { kind: string; pending: number; running: number; failed: number }[]
  recentFailures: { id: string; kind: string; attempts: number; lastError: string | null; updatedAt: string }[]
}

/** No tick within this window: the queue is offline (the global job-queue tick runs every few seconds). */
export const QUEUE_STALE_MS = 120_000

const QUEUE_STATE_ID = 'mail'

/** sent-mail statuses → the metric they count for. */
const METRIC_OF_STATUS: Record<string, AnalyticsMetric> = Object.fromEntries(ANALYTICS_METRICS.map((m) => [m, m]))

async function resolveDb(db: DbHandle): Promise<AppDatabase> {
  return typeof db === 'function' ? await db() : db
}

export class MailAnalyticsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MailAnalyticsError'
  }
}

export class MailAnalyticsService {
  constructor(private readonly deps: { db: DbHandle; now?: () => Date }) {}

  private db(): Promise<AppDatabase> {
    return resolveDb(this.deps.db)
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  /** The WHERE part on mail_messages m for a filter. */
  private messageFilter(f: AnalyticsFilter): SQL {
    const marketing = sql.join(
      MARKETING_SOURCES.map((s) => sql`${s}`),
      sql`, `,
    )
    const parts: SQL[] = [sql`true`]
    if (f.kind === 'marketing') parts.push(sql`m.source IN (${marketing})`)
    if (f.kind === 'transactional') parts.push(sql`m.source NOT IN (${marketing})`)
    if (f.sender) parts.push(sql`lower(m.from_address) = ${f.sender.trim().toLowerCase()}`)
    if (f.domain) parts.push(sql`lower(split_part(m.from_address, '@', 2)) = ${f.domain.trim().toLowerCase()}`)
    return sql.join(parts, sql` AND `)
  }

  /** Daily sent / delivered / opened / clicked / bounced / complained over the last `days` days (UTC days). */
  async timeSeries(input: AnalyticsFilter & { days: number }): Promise<EmailTimeSeries> {
    const now = this.now()
    const since = periodStart(input.days, now)
    const rows = rowsFromDbExecute<{ day: string; status: string; n: number }>(
      await (await this.db()).execute(sql`
        WITH firsts AS (
          SELECT DISTINCT ON (e.message_id, e.status) e.status, e.occurred_at
          FROM mail_message_events e
          JOIN mail_messages m ON m.id = e.message_id
          WHERE e.occurred_at >= ${since.toISOString()}::timestamptz
            AND e.status IN (${sql.join(
              ANALYTICS_METRICS.map((s) => sql`${s}`),
              sql`, `,
            )})
            AND ${this.messageFilter(input)}
          ORDER BY e.message_id, e.status, e.occurred_at
        )
        SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, status, count(*)::int AS n
        FROM firsts GROUP BY 1, 2`),
    )
    return fillSeries(
      rows.flatMap((r) => (METRIC_OF_STATUS[r.status] ? [{ date: r.day, metric: METRIC_OF_STATUS[r.status]!, n: Number(r.n) }] : [])),
      input.days,
      now,
    )
  }

  /** The same totals per kind of mail, side by side (the Email area's two overviews). */
  async kindTotals(days: number, f: Omit<AnalyticsFilter, 'kind'> = {}): Promise<Record<'transactional' | 'marketing', MetricCounts>> {
    const [transactional, marketing] = await Promise.all([
      this.timeSeries({ ...f, kind: 'transactional', days }),
      this.timeSeries({ ...f, kind: 'marketing', days }),
    ])
    return { transactional: transactional.totalCounts, marketing: marketing.totalCounts }
  }

  /** The totals per sender address over the period, busiest first. */
  async senders(input: { days: number; kind?: MailKindFilter; limit?: number }): Promise<SenderBreakdownRow[]> {
    const since = periodStart(input.days, this.now())
    const rows = rowsFromDbExecute<{ sender: string; status: string; n: number }>(
      await (await this.db()).execute(sql`
        WITH firsts AS (
          SELECT DISTINCT ON (e.message_id, e.status) lower(m.from_address) AS sender, e.status
          FROM mail_message_events e
          JOIN mail_messages m ON m.id = e.message_id
          WHERE e.occurred_at >= ${since.toISOString()}::timestamptz
            AND e.status IN (${sql.join(
              ANALYTICS_METRICS.map((s) => sql`${s}`),
              sql`, `,
            )})
            AND ${this.messageFilter({ kind: input.kind })}
          ORDER BY e.message_id, e.status, e.occurred_at
        )
        SELECT sender, status, count(*)::int AS n FROM firsts GROUP BY 1, 2`),
    )
    const bySender = new Map<string, MetricCounts>()
    for (const r of rows) {
      const metric = METRIC_OF_STATUS[r.status]
      if (!metric) continue
      const counts = bySender.get(r.sender) ?? zeroCounts()
      counts[metric] += Number(r.n)
      bySender.set(r.sender, counts)
    }
    return [...bySender.entries()]
      .map(([sender, counts]) => ({ sender, ...counts }))
      .sort((a, b) => b.sent - a.sent || a.sender.localeCompare(b.sender))
      .slice(0, input.limit ?? 50)
  }

  /**
   * Owlery's reputation metrics, all time: delivered mails, and the recipients that hard-bounced or
   * complained (the reputation ledger, which leaves out Amazon's own suppression-list bounces), with their
   * rates per delivered mail.
   */
  async reputation(f: AnalyticsFilter = {}): Promise<ReputationMetrics> {
    const db = await this.db()
    const [delivered] = rowsFromDbExecute<{ n: number }>(
      await db.execute(sql`
        SELECT count(DISTINCT e.message_id)::int AS n
        FROM mail_message_events e JOIN mail_messages m ON m.id = e.message_id
        WHERE e.status = 'delivered' AND ${this.messageFilter(f)}`),
    )
    const marketing = sql.join(
      MARKETING_SOURCES.map((s) => sql`${s}`),
      sql`, `,
    )
    const parts: SQL[] = [sql`kind IN ('hard_bounce', 'complaint')`]
    if (f.kind === 'marketing') parts.push(sql`origin IN (${marketing})`)
    if (f.kind === 'transactional') parts.push(sql`origin NOT IN (${marketing})`)
    if (f.sender) parts.push(sql`lower(sender) = ${f.sender.trim().toLowerCase()}`)
    if (f.domain) parts.push(sql`lower(split_part(sender, '@', 2)) = ${f.domain.trim().toLowerCase()}`)
    const ledger = rowsFromDbExecute<{ kind: string; n: number }>(
      await db.execute(sql`
        SELECT kind, coalesce(sum(recipients), 0)::int AS n FROM mail_reputation_ledger
        WHERE ${sql.join(parts, sql` AND `)} GROUP BY kind`),
    )
    const of = (k: string) => Number(ledger.find((r) => r.kind === k)?.n ?? 0)
    return reputationMetrics(Number(delivered?.n ?? 0), of('hard_bounce'), of('complaint'))
  }

  // ─── the queue (Owlery's worker status) ────────────────────────────────────

  private async state() {
    const db = await this.db()
    await db.insert(mailQueueState).values({ id: QUEUE_STATE_ID }).onConflictDoNothing()
    const [row] = await db.select().from(mailQueueState).where(eq(mailQueueState.id, QUEUE_STATE_ID)).limit(1)
    if (!row) throw new Error('mail_queue_state row missing after insert')
    return row
  }

  /** Is the queue paused? The tick asks before it runs any job. */
  async isPaused(): Promise<boolean> {
    return (await this.state()).paused
  }

  /** The heartbeat: called by every email tick. */
  async beat(pid: number): Promise<void> {
    const now = this.now()
    await (await this.db())
      .insert(mailQueueState)
      .values({ id: QUEUE_STATE_ID, lastTickAt: now, lastTickPid: pid, updatedAt: now })
      .onConflictDoUpdate({ target: mailQueueState.id, set: { lastTickAt: now, lastTickPid: pid } })
  }

  async status(): Promise<QueueStatus> {
    const db = await this.db()
    const state = await this.state()
    const rows = await db
      .select({ kind: mailJobs.kind, status: mailJobs.status, n: sql<number>`count(*)::int` })
      .from(mailJobs)
      .where(inArray(mailJobs.status, ['pending', 'running', 'failed']))
      .groupBy(mailJobs.kind, mailJobs.status)
    const byKind = new Map<string, { kind: string; pending: number; running: number; failed: number }>()
    const totals = { pending: 0, running: 0, failed: 0 }
    for (const r of rows) {
      const entry = byKind.get(r.kind) ?? { kind: r.kind, pending: 0, running: 0, failed: 0 }
      const key = r.status as 'pending' | 'running' | 'failed'
      entry[key] = Number(r.n)
      totals[key] += Number(r.n)
      byKind.set(r.kind, entry)
    }
    const failures = await db
      .select({ id: mailJobs.id, kind: mailJobs.kind, attempts: mailJobs.attempts, lastError: mailJobs.lastError, updatedAt: mailJobs.updatedAt })
      .from(mailJobs)
      .where(eq(mailJobs.status, 'failed'))
      .orderBy(desc(mailJobs.updatedAt))
      .limit(20)
    const age = state.lastTickAt ? this.now().getTime() - state.lastTickAt.getTime() : Number.POSITIVE_INFINITY
    const alive = age <= QUEUE_STALE_MS
    return {
      status: state.paused ? 'paused' : alive ? 'running' : 'offline',
      alive,
      paused: state.paused,
      pausedBy: state.pausedBy,
      pausedAt: state.pausedAt?.toISOString() ?? null,
      lastTickAt: state.lastTickAt?.toISOString() ?? null,
      lastTickPid: state.lastTickPid,
      staleMs: QUEUE_STALE_MS,
      totals,
      queues: [...byKind.values()].sort((a, b) => a.kind.localeCompare(b.kind)),
      recentFailures: failures.map((f) => ({ ...f, updatedAt: f.updatedAt.toISOString() })),
    }
  }

  /** Stop running jobs (nothing is lost: due jobs wait) — Owlery's pause/stop. */
  async pause(by: string): Promise<QueueStatus> {
    await this.state()
    const now = this.now()
    await (await this.db())
      .update(mailQueueState)
      .set({ paused: true, pausedBy: by, pausedAt: now, updatedAt: now })
      .where(eq(mailQueueState.id, QUEUE_STATE_ID))
    return this.status()
  }

  /** Run jobs again — Owlery's start. */
  async resume(): Promise<QueueStatus> {
    await this.state()
    await (await this.db())
      .update(mailQueueState)
      .set({ paused: false, pausedBy: null, pausedAt: null, updatedAt: this.now() })
      .where(eq(mailQueueState.id, QUEUE_STATE_ID))
    return this.status()
  }

  /** Every failed job (or one) back to pending, attempts reset: they run on the next tick. Returns how many. */
  async retryFailed(jobId?: string): Promise<number> {
    const rows = await (await this.db())
      .update(mailJobs)
      .set({ status: 'pending', attempts: 0, runAt: this.now(), updatedAt: this.now() })
      .where(and(eq(mailJobs.status, 'failed'), ...(jobId ? [eq(mailJobs.id, jobId)] : [])))
      .returning({ id: mailJobs.id })
    if (jobId && rows.length === 0) throw new MailAnalyticsError('That job is not failed (any more).')
    return rows.length
  }
}

const host = globalThis as { __eeMailAnalytics?: MailAnalyticsService }

export function mailAnalytics(): MailAnalyticsService {
  if (!host.__eeMailAnalytics) {
    host.__eeMailAnalytics = new MailAnalyticsService({
      db: async () => {
        const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
        return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
      },
    })
  }
  return host.__eeMailAnalytics
}
