import { describe, expect, it } from 'vitest'
import { assertWithinCompanyMonthlyLimit, companyMonthlyAi, parseStoredLimitEur, type CompanyMonthlyLimitDeps } from './company-monthly-limit'
import { isAiBudgetNotSetError, isAiCreditEmptyError, isLlmDailyCapError, LlmDailyCapError } from './errors'

const BILLING = { currency: 'EUR', markup: 1.2, usdToEur: 0.9, rateDay: '2026-12-07' } as const

function deps(input: { limit: number | null; usd?: number; on?: boolean; billing?: typeof BILLING | null; now?: string; plan?: boolean; left?: number }) {
  const asked: string[] = []
  const d: CompanyMonthlyLimitDeps = {
    read: async () => ({ limitEur: input.limit, useEigenInference: input.on ?? true }),
    onPlan: async () => input.plan ?? input.left !== undefined,
    credit: async () => (input.left === undefined ? null : { leftEur: input.left, paidEur: 10, stepEuros: 5, minEuros: 5, maxEuros: 500 }),
    billing: async () => (input.billing === undefined ? BILLING : input.billing),
    providerUsdSince: async (since) => {
      asked.push(since.toISOString())
      return input.usd ?? 0
    },
    now: () => new Date(input.now ?? '2026-12-31T23:59:59Z'),
  }
  return { d, asked }
}

describe('the company’s monthly eigenInference limit', () => {
  it('counts what the month is invoiced at (provider USD × markup × rate), from the 1st UTC', async () => {
    const under = deps({ limit: 20, usd: 18.51 }) // €19.99
    await expect(assertWithinCompanyMonthlyLimit(under.d)).resolves.toBeUndefined()
    expect(under.asked).toEqual(['2026-12-01T00:00:00.000Z'])
    const over = await assertWithinCompanyMonthlyLimit(deps({ limit: 20, usd: 18.52 }).d).catch((e) => e) // €20.00
    expect(over).toBeInstanceOf(LlmDailyCapError)
    expect(over.message).toMatch(/AI limit of €20\.00 for this month/)
  })

  it('no limit, or a company on its own key: nothing is refused or counted', async () => {
    for (const input of [{ limit: null, usd: 999 }, { limit: 1, usd: 999, on: false }]) {
      const { d, asked } = deps(input)
      await expect(assertWithinCompanyMonthlyLimit(d)).resolves.toBeUndefined()
      expect(asked).toEqual([])
    }
  })

  it('prepaid: no credit, no AI (and a limit does not change that); with credit it runs, and a limit still brakes', async () => {
    for (const input of [{ limit: null, left: 0 }, { limit: 50, left: 0 }]) {
      const err = await assertWithinCompanyMonthlyLimit(deps(input).d).catch((e) => e)
      expect(isAiCreditEmptyError(err)).toBe(true)
      expect(isLlmDailyCapError(new Error('turn failed', { cause: err }))).toBe(true)
    }
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: null, left: 0.01 }).d)).resolves.toBeUndefined()
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: null, left: 0, on: false }).d)).resolves.toBeUndefined()
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: 1, left: 9, usd: 5 }).d)).rejects.toThrow(/AI limit of €1\.00/)
    expect(await companyMonthlyAi(deps({ limit: null, left: 5 }).d)).toMatchObject({ limitEur: null, budgetRequired: false })
  })

  it('billed by contract: nothing is spent before somebody set a budget; on its own key or with a budget it runs', async () => {
    const unset = deps({ limit: null, plan: true })
    const err = await assertWithinCompanyMonthlyLimit(unset.d).catch((e) => e)
    expect(isAiBudgetNotSetError(err)).toBe(true)
    expect(isLlmDailyCapError(new Error('turn failed', { cause: err }))).toBe(true)
    expect(unset.asked).toEqual([])
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: null, plan: true, on: false }).d)).resolves.toBeUndefined()
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: 5, plan: true, usd: 1 }).d)).resolves.toBeUndefined()
    expect(await companyMonthlyAi(unset.d)).toMatchObject({ limitEur: null, budgetRequired: true, spentEur: 0 })
  })

  it('a limit without EUR billing fails loud, never as "no limit"', async () => {
    await expect(assertWithinCompanyMonthlyLimit(deps({ limit: 20, billing: null }).d)).rejects.toThrow(/EE_AI_BILLING_/)
  })

  it('reads the month for Settings; the count starts again on the 1st, across the year', async () => {
    expect(await companyMonthlyAi(deps({ limit: 20, usd: 10 }).d)).toEqual({ limitEur: 20, budgetRequired: false, spentEur: 10.8, resetsAt: '2027-01-01T00:00:00.000Z' })
    expect(await companyMonthlyAi(deps({ limit: null, billing: null }).d)).toMatchObject({ limitEur: null, spentEur: null })
  })

  it('a broken stored value fails loud', () => {
    expect(parseStoredLimitEur('20.00')).toBe(20)
    expect(parseStoredLimitEur(null)).toBeNull()
    for (const raw of ['', '0', '-1', 'x']) expect(() => parseStoredLimitEur(raw)).toThrow(/monthly_limit_eur/)
  })
})
