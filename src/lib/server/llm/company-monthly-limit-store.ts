import { eq } from 'drizzle-orm'
import type postgres from 'postgres'
import { readEigenInferenceUsdSince } from '$lib/server/ai-usage/store'
import { getDb } from '$lib/server/db'
import { companyAi } from '$lib/server/db/company.schema'
import { createAdminSql } from '$lib/server/job-queue/admin-db'
import { parseStoredLimitEur } from './company-monthly-limit'

/**
 * Storage behind the company's monthly eigenInference limit: the limit on the company_ai row
 * (migration 0245) and the company-wide month sum. activity_call_log is row-level secured per
 * person, so the sum reads on one admin connection kept for the process, at most every
 * {@link SUM_TTL_MS} (the gateway asks before every model call): a limit is overshot by what runs
 * in those seconds, as it is by calls already in flight.
 */

const ROW = 'company'
const MISSING_ROW = 'The company AI settings row is missing (migration 0160_company_ai did not run).'
export const SUM_TTL_MS = 10_000

let admin: postgres.Sql | undefined
/** By moment: the month (the limit) and the first day not settled yet (the credit). */
const cached = new Map<number, { at: number; usd: Promise<number> }>()

export const companyMonthlyLimitStore = {
  async read(): Promise<{ limitEur: number | null; useEigenInference: boolean }> {
    const [row] = await getDb()
      .select({ limit: companyAi.monthlyLimitEur, on: companyAi.useEigenInference })
      .from(companyAi)
      .where(eq(companyAi.id, ROW))
      .limit(1)
    if (!row) throw new Error(MISSING_ROW)
    return { limitEur: parseStoredLimitEur(row.limit), useEigenInference: row.on }
  },

  async setLimitEur(value: number | null, by: string): Promise<void> {
    const updated = await getDb()
      .update(companyAi)
      .set({ monthlyLimitEur: value === null ? null : value.toFixed(2), updatedBy: by, updatedAt: new Date() })
      .where(eq(companyAi.id, ROW))
      .returning({ id: companyAi.id })
    if (updated.length !== 1) throw new Error(MISSING_ROW)
  },

  providerUsdSince(since: Date): Promise<number> {
    const now = Date.now()
    const key = since.getTime()
    for (const [k, e] of cached) if (now - e.at >= SUM_TTL_MS) cached.delete(k)
    const hit = cached.get(key)
    if (hit) return hit.usd
    admin ??= createAdminSql(1)
    const entry = { at: now, usd: readEigenInferenceUsdSince(admin, since) }
    cached.set(key, entry)
    // A failed read is not kept: the next call asks again.
    entry.usd.catch(() => {
      if (cached.get(key) === entry) cached.delete(key)
    })
    return entry.usd
  },
}
