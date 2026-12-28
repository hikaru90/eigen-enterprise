import { authSql } from '$lib/server/db/auth-db'
import { createAdminSql } from '$lib/server/job-queue/admin-db'
import {
  addServerErrors,
  createActivityRecorder,
  createErrorCounter,
  pruneUsageSignals,
  readActivity,
  utcDay,
  writeActivityDay,
  writeSignIn,
  type OsActivity,
} from './activity'

/**
 * The live usage signals (./activity.ts): the recorders write over Better Auth's own pool (company-level tables,
 * no RLS, never a request's connection); ee's read runs on a short-lived admin connection, as the AI usage read does.
 */

export const activityRecorder = createActivityRecorder({ write: (userId, day, at) => writeActivityDay(authSql, userId, day, at) })

export const serverErrors = createErrorCounter({ add: (day, count) => addServerErrors(authSql, day, count) })

/** A session was created (auth.ts): a failed write is logged, never a failed sign-in. */
export async function recordSignIn(userId: string): Promise<void> {
  try {
    await writeSignIn(authSql, userId, new Date())
  } catch (err) {
    console.error('[usage-signals] recording a sign-in failed', { message: err instanceof Error ? err.message : String(err) })
  }
}

let prunedOn: string | null = null

/** ee asks once a poll; the old rows go once a day. */
export async function liveActivity(): Promise<OsActivity> {
  const sql = createAdminSql(1)
  try {
    const now = new Date()
    if (prunedOn !== utcDay(now)) {
      await pruneUsageSignals(sql, now)
      prunedOn = utcDay(now)
    }
    return await readActivity(sql, now)
  } finally {
    await sql.end()
  }
}
