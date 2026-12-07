import type { CheckResult } from './checks'
import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm'
import type { SecurityCheckId, SecurityEvent } from '$lib/security/types'
import type { AppDatabase } from '$lib/server/db'
import { securityCheck, securityHistory, securityRun } from '$lib/server/db/security.schema'
import { settle, type CheckState } from './state'

/** A run is a few reads (each check ends after a minute): an older lease is a run that died with its process. */
const LEASE_MS = 10 * 60_000
export const HISTORY_SHOWN = 30
const HISTORY_KEPT_DAYS = 365
const ROW = 'company'

export type HistoryRow = { id: string; checkId: SecurityCheckId; event: SecurityEvent; status: 'critical' | 'attention'; byUser: string | null; note: string | null; at: Date }

export type SecurityStore = {
  /** Takes the lease; false while another run is going on, or (with `dueBefore`) when one ended since then. */
  claimRun(now: Date, dueBefore?: Date): Promise<boolean>
  /** Gives the lease back after a run that could not be saved. */
  releaseRun(): Promise<void>
  /** Saves a run in one transaction and answers the checks admins must hear about (recorded as told). */
  saveRun(results: CheckResult[], now: Date): Promise<CheckState[]>
  read(): Promise<{ checks: CheckState[]; history: HistoryRow[]; finishedAt: Date | null; running: boolean }>
  /** The critical findings admins were told about and nobody accepted. */
  announced(): Promise<CheckState[]>
  /** False when there is no open, unaccepted finding (for undo: no accepted one). */
  accept(id: SecurityCheckId, by: string, note: string, now: Date): Promise<boolean>
  undoAccept(id: SecurityCheckId, by: string, now: Date): Promise<boolean>
}

export function dbSecurityStore(db: () => AppDatabase): SecurityStore {
  return {
    async claimRun(now, dueBefore) {
      const rows = await db()
        .update(securityRun)
        .set({ runningSince: now })
        .where(
          and(
            eq(securityRun.id, ROW),
            or(isNull(securityRun.runningSince), lt(securityRun.runningSince, new Date(now.getTime() - LEASE_MS))),
            dueBefore ? or(isNull(securityRun.finishedAt), lt(securityRun.finishedAt, dueBefore)) : undefined,
          ),
        )
        .returning({ id: securityRun.id })
      return rows.length === 1
    },
    async releaseRun() {
      await db().update(securityRun).set({ runningSince: null }).where(eq(securityRun.id, ROW))
    },
    saveRun: (results, now) =>
      db().transaction(async (tx) => {
        const rows = await tx.select().from(securityCheck).for('update')
        const before = new Map(rows.map((r) => [r.checkId, r as CheckState]))
        const announce: CheckState[] = []
        const history: Array<typeof securityHistory.$inferInsert> = []
        for (const result of results) {
          const change = settle(before.get(result.id) ?? null, result, now)
          const { checkId, ...set } = change.state
          await tx.insert(securityCheck).values(change.state).onConflictDoUpdate({ target: securityCheck.checkId, set })
          history.push(...change.events.map((e) => ({ ...e, checkId, at: now })))
          if (change.announce) announce.push(change.state)
        }
        // A check that no longer applies to this install leaves, and with it its finding.
        const gone = rows.filter((r) => !results.some((x) => x.id === r.checkId))
        if (gone.length) {
          await tx.delete(securityCheck).where(inArray(securityCheck.checkId, gone.map((r) => r.checkId)))
          for (const g of gone) if (g.openStatus) history.push({ checkId: g.checkId, event: 'resolved', status: g.openStatus, at: now })
        }
        if (history.length) await tx.insert(securityHistory).values(history)
        await tx.delete(securityHistory).where(lt(securityHistory.at, sql`${now.toISOString()}::timestamptz - make_interval(days => ${HISTORY_KEPT_DAYS})`))
        const done = await tx.update(securityRun).set({ runningSince: null, finishedAt: now }).where(eq(securityRun.id, ROW)).returning({ id: securityRun.id })
        if (done.length !== 1) throw new Error('security_run has no company row (migration 0253 adds it)')
        return announce
      }),
    async read() {
      const d = db()
      const checks = await d.select().from(securityCheck)
      const history = await d.select().from(securityHistory).orderBy(desc(securityHistory.at), desc(securityHistory.id)).limit(HISTORY_SHOWN)
      const [run] = await d.select().from(securityRun).where(eq(securityRun.id, ROW))
      if (!run) throw new Error('security_run has no company row (migration 0253 adds it)')
      return { checks, history, finishedAt: run.finishedAt, running: run.runningSince !== null && Date.now() - run.runningSince.getTime() < LEASE_MS }
    },
    announced: () =>
      db()
        .select()
        .from(securityCheck)
        .where(and(eq(securityCheck.openStatus, 'critical'), isNotNull(securityCheck.notifiedAt), isNull(securityCheck.acceptedAt))),
    accept: (id, by, note, now) =>
      db().transaction(async (tx) => {
        const [row] = await tx
          .update(securityCheck)
          .set({ acceptedAt: now, acceptedBy: by, acceptedNote: note })
          .where(and(eq(securityCheck.checkId, id), isNotNull(securityCheck.openStatus), isNull(securityCheck.acceptedAt), notInArray(securityCheck.status, ['unknown', 'ok'])))
          .returning({ status: securityCheck.openStatus })
        if (!row) return false
        await tx.insert(securityHistory).values({ checkId: id, event: 'accepted', status: row.status!, byUser: by, note, at: now })
        return true
      }),
    undoAccept: (id, by, now) =>
      db().transaction(async (tx) => {
        const [row] = await tx
          .update(securityCheck)
          .set({ acceptedAt: null, acceptedBy: null, acceptedNote: null })
          .where(and(eq(securityCheck.checkId, id), isNotNull(securityCheck.acceptedAt)))
          .returning({ status: securityCheck.openStatus })
        if (!row) return false
        await tx.insert(securityHistory).values({ checkId: id, event: 'accept_undone', status: row.status!, byUser: by, at: now })
        return true
      }),
  }
}
