import { eq } from 'drizzle-orm'
import type postgres from 'postgres'
import { readTraceCallRows, type TraceCallRow } from '$lib/server/activity/trace-cost'
import { getDb } from '$lib/server/db'
import { companyAi } from '$lib/server/db/company.schema'
import { createAdminSql } from '$lib/server/job-queue/admin-db'

/**
 * Storage behind "Most one answer may cost" (company_ai.reply_budget, migration 0291): the amount
 * in the AI usage overview's currency. The settings tools read and write it in the person's own
 * database scope; the durable agent's model steps run in pi-durable's scheduler with no request in
 * scope, so the question budget reads the amount and the question's cost on one admin connection
 * kept for the process (activity_call_log is row-level secured per person, and a question's cost
 * includes rows another person pays, as the reply's cost line does).
 */

const ROW = 'company'
const MISSING_ROW = 'The company AI settings row is missing (migration 0160_company_ai did not run).'

let admin: postgres.Sql | undefined
const adminSql = () => (admin ??= createAdminSql(1))

/** The stored amount: a positive decimal string (the column is NOT NULL with a CHECK). Anything else fails loud. */
export function parseStoredReplyBudget(raw: string | null | undefined): number {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`company_ai.reply_budget holds ${JSON.stringify(raw)}; it must be a positive amount.`)
  }
  return value
}

export const companyReplyBudgetStore = {
  /** In the person's database scope (the settings tools). */
  async read(): Promise<number> {
    const [row] = await getDb().select({ amount: companyAi.replyBudget }).from(companyAi).where(eq(companyAi.id, ROW)).limit(1)
    if (!row) throw new Error(MISSING_ROW)
    return parseStoredReplyBudget(row.amount)
  },

  async set(amount: number, by: string): Promise<void> {
    const updated = await getDb()
      .update(companyAi)
      .set({ replyBudget: amount.toFixed(2), updatedBy: by, updatedAt: new Date() })
      .where(eq(companyAi.id, ROW))
      .returning({ id: companyAi.id })
    if (updated.length !== 1) throw new Error(MISSING_ROW)
  },

  /** Before a model step of the brain (no request in scope): the amount, on the admin connection. */
  async readForStep(): Promise<number> {
    const sql = adminSql()
    const [row] = await sql<{ amount: string }[]>`SELECT reply_budget::text AS amount FROM company_ai WHERE id = ${ROW}`
    if (!row) throw new Error(MISSING_ROW)
    return parseStoredReplyBudget(row.amount)
  },

  /** The model calls the question's trace caused so far (its turns, its tools, its background work). */
  traceRows(traceId: string): Promise<TraceCallRow[]> {
    return readTraceCallRows(adminSql(), traceId)
  },
}
