import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { creditStatementSchema } from '$lib/ai-usage/credit'
import { aiBillingFromEnv } from '$lib/server/ai-usage/billing-env'
import { getDb } from '$lib/server/db'
import { companyAi } from '$lib/server/db/company.schema'
import { readDomainsConfig } from '$lib/server/domains/config'
import { companyMonthlyLimitStore } from '$lib/server/llm/company-monthly-limit-store'
import { createAiCredit } from './credit'

const ROW = 'company'
const stored = z.object({ statement: creditStatementSchema, fetchedAt: z.iso.datetime() })

/** The live credit: the last statement on the company_ai row (migration 0255), the use from the cost log. */
export const aiCredit = createAiCredit({
  config: () => readDomainsConfig(process.env),
  fetch: (...args) => fetch(...args),
  read: async () => {
    const [row] = await getDb().select({ s: companyAi.creditStatement }).from(companyAi).where(eq(companyAi.id, ROW)).limit(1)
    return row?.s ? stored.parse(row.s) : null
  },
  write: async (s) => {
    const done = await getDb().update(companyAi).set({ creditStatement: s }).where(eq(companyAi.id, ROW)).returning({ id: companyAi.id })
    if (done.length !== 1) throw new Error('The company AI settings row is missing (migration 0160_company_ai did not run).')
  },
  billing: async () => aiBillingFromEnv(),
  usdSince: (since) => companyMonthlyLimitStore.providerUsdSince(since),
  now: () => new Date(),
})
