import type postgres from 'postgres'
import { z } from 'zod'
import { fleetAuthorized } from './seats'

/**
 * Usage signals for a hosted company (fleet feature `activity`, ee/src/fleet/protocol.ts activityV1): whether the
 * company uses its server and what the server needs. Counted here (member_sign_ins, member_activity_days,
 * server_error_days, migration 0306); ee asks GET /api/fleet/activity on loopback with EE_FLEET_LOCAL_TOKEN, adds
 * its own watchdog restarts and sends the result in its report.
 *
 * Privacy (owner, 2026-12-28): only counts and machine figures leave the server. The answer below carries no
 * person's id, name or address, no content, no IP or user agent, and nothing about which modules, features or
 * pages are used. The rows behind it stay here, for RETENTION_DAYS.
 */

/** The answer (activityV1 without restartsByDay, which only ee knows). Mirrors the protocol; checked in the spec. */
const dayCount = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), count: z.number().int().min(0) }).strict()
export const osActivitySchema = z
  .object({
    activePeople1d: z.number().int().min(0),
    activePeople7d: z.number().int().min(0),
    activePeople30d: z.number().int().min(0),
    lastSignInAt: z.iso.datetime({ offset: true }).nullable(),
    signInsByDay: z.array(dayCount).max(31),
    activeByDay: z.array(dayCount).max(31),
    errorsByDay: z.array(dayCount).max(31),
    storage: z.object({ databaseBytes: z.number().min(0).nullable(), filesBytes: z.number().min(0).nullable() }).strict(),
  })
  .strict()
export type OsActivity = z.infer<typeof osActivitySchema>

/** The days a report covers: today and the 29 before it (UTC). */
export const REPORT_DAYS = 30
/** How long the rows behind the counts are kept. */
export const RETENTION_DAYS = 35
/** A member's activity row moves on at most this often (one write per member per hour, at most). */
export const ACTIVITY_WRITE_MS = 60 * 60_000
/** Server errors are counted in memory and written together at most this often. */
export const ERROR_FLUSH_MS = 10_000

const DAY_MS = 86_400_000

/** The UTC day of a moment, YYYY-MM-DD. */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10)
/** The moment a UTC day starts (never the database's own time zone). */
const dayStart = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

/** The first UTC day of the report window ending today. */
export function windowStart(now: Date, days = REPORT_DAYS): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return utcDay(new Date(today - (days - 1) * DAY_MS))
}

// ── recording ───────────────────────────────────────────────────────────────

/**
 * A member's signed-in request (hooks.server.ts): the first one of a UTC day writes their day row, later ones move
 * its last_at on at most once an hour. In memory per process, so a request costs nothing in between. A failed write
 * is logged (each distinct reason once) and tried again on the member's next request.
 */
export function createActivityRecorder(deps: {
  /** Upsert the member's day row: first_at on insert, last_at = at. Only human production members get one. */
  write(userId: string, day: string, at: Date): Promise<void>
  now?: () => Date
  log?: (message: string) => void
}) {
  const written = new Map<string, { day: string; at: number }>()
  let lastError: string | null = null
  const log = deps.log ?? ((message: string) => console.error(`[usage-signals] ${message}`))
  return {
    /** Never throws and never waits for the database: the request goes on. Resolves when the write (if any) is done. */
    seen(userId: string): Promise<void> {
      const now = deps.now ? deps.now() : new Date()
      const day = utcDay(now)
      const last = written.get(userId)
      if (last && last.day === day && now.getTime() - last.at < ACTIVITY_WRITE_MS) return Promise.resolve()
      written.set(userId, { day, at: now.getTime() })
      return deps.write(userId, day, now).then(
        () => {
          lastError = null
        },
        (err: unknown) => {
          written.delete(userId)
          const message = `recording a member's activity failed: ${err instanceof Error ? err.message : String(err)}`
          if (message !== lastError) log(message)
          lastError = message
        },
      )
    },
  }
}

/**
 * The server's own errors (an HTTP 5xx answer): counted in memory per UTC day and added to server_error_days at most
 * every ERROR_FLUSH_MS, so an error storm is one write. A failed write keeps the counts for the next one.
 */
export function createErrorCounter(deps: {
  add(day: string, count: number): Promise<void>
  now?: () => Date
  log?: (message: string) => void
  schedule?: (fn: () => void, ms: number) => void
}) {
  const pending = new Map<string, number>()
  let scheduled = false
  const log = deps.log ?? ((message: string) => console.error(`[usage-signals] ${message}`))
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      if (typeof t.unref === 'function') t.unref()
    })
  async function flush(): Promise<void> {
    scheduled = false
    const batch = [...pending]
    pending.clear()
    for (const [day, count] of batch) {
      try {
        await deps.add(day, count)
      } catch (err) {
        pending.set(day, (pending.get(day) ?? 0) + count)
        log(`counting server errors failed (kept for the next try): ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (pending.size > 0 && !scheduled) {
      scheduled = true
      schedule(() => void flush(), ERROR_FLUSH_MS)
    }
  }
  return {
    record(): void {
      const day = utcDay(deps.now ? deps.now() : new Date())
      pending.set(day, (pending.get(day) ?? 0) + 1)
      if (scheduled) return
      scheduled = true
      schedule(() => void flush(), ERROR_FLUSH_MS)
    },
    flush,
  }
}

// ── the SQL ─────────────────────────────────────────────────────────────────

type Sql = postgres.Sql | postgres.TransactionSql

/** A moment as text: the app's client is shared with Drizzle, which switches off postgres.js's own Date conversion. */
const ts = (at: Date): string => at.toISOString()

/** The member's day row, only for a human production member (co-workers and harness accounts are never counted). */
export async function writeActivityDay(sql: Sql, userId: string, day: string, at: Date): Promise<void> {
  await sql`
    INSERT INTO member_activity_days (user_id, day, first_at, last_at)
    SELECT u.id, ${day}::date, ${ts(at)}::timestamptz, ${ts(at)}::timestamptz FROM "user" u
    WHERE u.id = ${userId} AND u.account_kind = 'production' AND u.kind = 'human'
    ON CONFLICT (user_id, day) DO UPDATE SET last_at = GREATEST(member_activity_days.last_at, excluded.last_at)`
}

/** A sign-in (a session was created), only for a human production member. */
export async function writeSignIn(sql: Sql, userId: string, at: Date): Promise<void> {
  await sql`
    INSERT INTO member_sign_ins (user_id, at)
    SELECT u.id, ${ts(at)}::timestamptz FROM "user" u
    WHERE u.id = ${userId} AND u.account_kind = 'production' AND u.kind = 'human'`
}

export async function addServerErrors(sql: Sql, day: string, count: number): Promise<void> {
  await sql`
    INSERT INTO server_error_days (day, count) VALUES (${day}::date, ${count})
    ON CONFLICT (day) DO UPDATE SET count = server_error_days.count + excluded.count`
}

/** Drop the rows older than RETENTION_DAYS (nothing reads them). */
export async function pruneUsageSignals(sql: Sql, now: Date): Promise<void> {
  const before = windowStart(now, RETENTION_DAYS)
  await sql`DELETE FROM member_sign_ins WHERE at < ${ts(dayStart(before))}::timestamptz`
  await sql`DELETE FROM member_activity_days WHERE day < ${before}::date`
  await sql`DELETE FROM server_error_days WHERE day < ${before}::date`
}

const dayRows = (rows: Array<{ day: string; count: string | number }>) => rows.map((r) => ({ day: String(r.day), count: Number(r.count) }))

/** The counts ee reports. Only members who still are human production members count (a removed one's rows are gone). */
export async function readActivity(sql: Sql, now: Date): Promise<OsActivity> {
  const from = windowStart(now)
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS)
  const human = sql`JOIN "user" u ON u.id = a.user_id AND u.account_kind = 'production' AND u.kind = 'human'`
  const [people] = await sql<Array<{ d1: string; d7: string; d30: string }>>`
    SELECT
      count(DISTINCT a.user_id) FILTER (WHERE a.last_at >= ${ts(ago(1))}::timestamptz)::text AS d1,
      count(DISTINCT a.user_id) FILTER (WHERE a.last_at >= ${ts(ago(7))}::timestamptz)::text AS d7,
      count(DISTINCT a.user_id) FILTER (WHERE a.last_at >= ${ts(ago(30))}::timestamptz)::text AS d30
    FROM member_activity_days a ${human}
    WHERE a.day >= ${utcDay(ago(31))}::date`
  const [last] = await sql<Array<{ at: Date | null }>>`SELECT max(a.at) AS at FROM member_sign_ins a ${human}`
  const signIns = await sql<Array<{ day: string; count: string }>>`
    SELECT to_char((a.at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day, count(*)::text AS count
    FROM member_sign_ins a ${human}
    WHERE a.at >= ${ts(dayStart(from))}::timestamptz
    GROUP BY 1 ORDER BY 1`
  const active = await sql<Array<{ day: string; count: string }>>`
    SELECT to_char(a.day, 'YYYY-MM-DD') AS day, count(DISTINCT a.user_id)::text AS count
    FROM member_activity_days a ${human}
    WHERE a.day >= ${from}::date
    GROUP BY 1 ORDER BY 1`
  const errors = await sql<Array<{ day: string; count: number }>>`
    SELECT to_char(day, 'YYYY-MM-DD') AS day, count FROM server_error_days WHERE day >= ${from}::date AND count > 0 ORDER BY day`
  const [db] = await sql<Array<{ n: string }>>`SELECT pg_database_size(current_database())::text AS n`
  // Drive's blobs (drive_blob_ref, kept exact by triggers): a server without Drive's table can't say.
  const [drive] = await sql<Array<{ exists: boolean }>>`SELECT to_regclass('public.drive_blob_ref') IS NOT NULL AS exists`
  const files = drive?.exists ? (await sql<Array<{ n: string }>>`SELECT coalesce(sum(size), 0)::text AS n FROM drive_blob_ref`)[0] : null
  return osActivitySchema.parse({
    activePeople1d: Number(people?.d1 ?? 0),
    activePeople7d: Number(people?.d7 ?? 0),
    activePeople30d: Number(people?.d30 ?? 0),
    lastSignInAt: last?.at ? new Date(last.at).toISOString() : null,
    signInsByDay: dayRows(signIns),
    activeByDay: dayRows(active),
    errorsByDay: dayRows(errors),
    storage: { databaseBytes: Number(db!.n), filesBytes: files ? Number(files.n) : null },
  })
}

// ── the loopback endpoint ───────────────────────────────────────────────────

/** GET /api/fleet/activity: ee's question (managed mode). 404 off a managed box, 401 without the exact token. */
export function activityHandler(deps: { token: string | undefined; read: () => Promise<OsActivity> }): (request: Request) => Promise<Response> {
  return async (request) => {
    const denied = fleetAuthorized(deps.token, request)
    if (denied) return denied
    return Response.json(osActivitySchema.parse(await deps.read()))
  }
}
