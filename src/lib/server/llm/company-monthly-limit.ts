import { invoicedEur, type AiBilling } from '$lib/ai-usage/billing'
import type { AiCreditView } from '$lib/ai-usage/credit'
import { AiBudgetNotSetError, AiCreditEmptyError, companyMonthlyLimitMessage, LlmDailyCapError } from './errors'

/**
 * The company's monthly eigenInference limit (owner, 2026-12-07), enforced at the gateway boundary
 * beside the per-member daily cap: once what the company is invoiced for eigenInference this UTC
 * calendar month reaches the limit, every model call is refused until the next month — for the
 * owner, admins, members and AI co-workers alike. A company on its own key is not limited: the
 * hosting does not invoice those calls.
 *
 * The amount is the invoiced one ($lib/ai-usage/billing): provider USD × markup × USD→EUR rate.
 * A limit without that billing cannot be counted and fails loud, never read as "no limit".
 *
 * On a hosted plan (EE_PLAN) nothing is spent before somebody said yes (owner, 2026-12-08): the company runs
 * on credit it bought ($lib/server/ai-credit), and the limit is an extra brake. A company billed by contract
 * has no credit: there an unset limit means AI is OFF until an owner or admin sets one. Self-hosted and comped
 * companies have no plan: unset = no limit.
 */
export type CompanyMonthlyLimitDeps = {
  read(): Promise<{ limitEur: number | null; useEigenInference: boolean }>
  /** The company is on a hosted plan: nothing is spent before somebody said yes. */
  onPlan(): Promise<boolean>
  /** Its prepaid credit; null = billed by contract. Asked only on a plan. */
  credit(): Promise<AiCreditView | null>
  billing(): Promise<AiBilling | null>
  /** Provider USD of every eigenInference call of the company since a moment. */
  providerUsdSince(since: Date): Promise<number>
  now(): Date
}

const store = async () => (await import('./company-monthly-limit-store')).companyMonthlyLimitStore

export const liveCompanyMonthlyLimitDeps: CompanyMonthlyLimitDeps = {
  read: async () => (await store()).read(),
  onPlan: async () => (await import('$lib/server/plan')).currentPlan() !== null,
  credit: async () => (await import('$lib/server/ai-credit')).aiCredit.current(),
  billing: async () => (await import('$lib/server/ai-usage/billing-env')).aiBillingFromEnv(),
  providerUsdSince: async (since) => (await store()).providerUsdSince(since),
  now: () => new Date(),
}

export function utcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

export function nextUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
}

/** The stored limit: null = none; otherwise a positive decimal string. Anything else fails loud. */
export function parseStoredLimitEur(raw: string | null): number | null {
  if (raw === null) return null
  const value = raw.trim() === '' ? Number.NaN : Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`company_ai.monthly_limit_eur holds ${JSON.stringify(raw)}; it must be NULL (no limit) or a positive EUR amount.`)
  }
  return value
}

export type CompanyMonthlyAi = {
  limitEur: number | null
  /** Billed by contract: limitEur null = AI is off, not unlimited. */
  budgetRequired: boolean
  /** Invoiced this UTC month so far; null when the company's AI is not invoiced in EUR here. */
  spentEur: number | null
  resetsAt: string
}

export async function companyMonthlyAi(deps: CompanyMonthlyLimitDeps = liveCompanyMonthlyLimitDeps): Promise<CompanyMonthlyAi> {
  const now = deps.now()
  const [{ limitEur }, onPlan, billing] = await Promise.all([deps.read(), deps.onPlan(), deps.billing()])
  const budgetRequired = onPlan && (await deps.credit()) === null
  const spentEur = billing === null ? null : invoicedEur(await deps.providerUsdSince(utcMonthStart(now)), billing)
  return { limitEur, budgetRequired, spentEur, resetsAt: nextUtcMonth(now).toISOString() }
}

export async function assertWithinCompanyMonthlyLimit(deps: CompanyMonthlyLimitDeps = liveCompanyMonthlyLimitDeps): Promise<void> {
  const { limitEur, useEigenInference } = await deps.read()
  if (!useEigenInference) return
  if (await deps.onPlan()) {
    const credit = await deps.credit()
    if (credit && credit.leftEur <= 0) throw new AiCreditEmptyError()
    if (!credit && limitEur === null) throw new AiBudgetNotSetError()
  }
  if (limitEur === null) return
  const billing = await deps.billing()
  if (billing === null) {
    throw new Error('A monthly eigenInference limit is set, but this server has no EUR billing (EE_AI_BILLING_*), so it cannot be counted.')
  }
  const spentEur = invoicedEur(await deps.providerUsdSince(utcMonthStart(deps.now())), billing)
  if (spentEur >= limitEur) {
    // The typed cap error every surface already understands (chat, co-workers, brain intake).
    const usd = (eur: number) => eur / billing.usdToEur
    throw new LlmDailyCapError({ capUsd: usd(limitEur), spentUsd: usd(spentEur), message: companyMonthlyLimitMessage(limitEur) })
  }
}
