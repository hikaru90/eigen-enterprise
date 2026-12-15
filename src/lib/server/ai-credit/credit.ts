import { z } from 'zod'
import { invoicedEur, type AiBilling } from '$lib/ai-usage/billing'
import { creditStatementSchema, type AiCreditView, type CreditPurchaseResult, type CreditStatement } from '$lib/ai-usage/credit'
import type { DomainsConfig } from '$lib/server/domains/config'

/**
 * The company's prepaid AI credit (src/lib/ai-usage/credit.ts). The hosting's last statement is kept in the
 * database, so a hosting that cannot be reached changes nothing: os knows every call since. Without any
 * statement yet there is no credit, never unlimited AI.
 */

export type StoredStatement = { statement: CreditStatement; fetchedAt: string }

export type AiCreditDeps = {
  /** The hosting's API and this server's token (EE_DOMAINS_*); null = not connected. */
  config(): DomainsConfig | null
  fetch: typeof fetch
  read(): Promise<StoredStatement | null>
  write(s: StoredStatement): Promise<void>
  billing(): Promise<AiBilling | null>
  /** Provider USD of every eigenInference call since a moment. */
  usdSince(since: Date): Promise<number>
  now(): Date
}

/** Out of credit: the hosting is asked again (it may just have been bought) at most this often. */
export const RETRY_MS = 30_000
/** With credit left a statement this old is renewed in the background. */
export const STALE_MS = 60 * 60_000
const READ_TIMEOUT_MS = 10_000
/** Stripe is asked several times for one purchase. */
const BUY_TIMEOUT_MS = 60_000

const answer = z.object({ credit: creditStatementSchema })
const confirmAnswer = answer.extend({ confirmUrl: z.url({ protocol: /^https$/ }) })
const refusal = z.object({ error: z.string(), reason: z.string().optional() })

const round6 = (eur: number) => Math.round(eur * 1e6) / 1e6
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 24 * 60 * 60_000)

export function createAiCredit(deps: AiCreditDeps) {
  let lastTry = 0

  async function keep(statement: CreditStatement) {
    await deps.write({ statement, fetchedAt: deps.now().toISOString() })
    return statement
  }

  function request(path: string, init: RequestInit, timeoutMs: number) {
    const config = deps.config()
    if (!config) throw new Error('This server is not connected to the hosting, so it has no AI credit.')
    return deps.fetch(`${config.apiBase}/api/ai-credit/v1${path}`, {
      ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(timeoutMs),
    })
  }

  /** Ask the hosting now; throws when it cannot say. */
  async function refresh(): Promise<CreditStatement> {
    lastTry = deps.now().getTime()
    const res = await request('', { method: 'GET' }, READ_TIMEOUT_MS)
    const parsed = answer.safeParse(await res.json().catch(() => null))
    if (!res.ok || !parsed.success) throw new Error(`the hosting did not say how much AI credit is left (${res.status})`)
    return keep(parsed.data.credit)
  }
  async function tryRefresh() {
    try {
      await refresh()
    } catch (err) {
      console.error(`[ai-credit] ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function view(s: Extract<CreditStatement, { prepaid: true }>): Promise<AiCreditView> {
    const { stepEuros, minEuros, maxEuros } = s
    const base = { paidEur: s.paidCents / 100, stepEuros, minEuros, maxEuros }
    if (s.paidCents === 0 || s.usedThroughDay === null) return { leftEur: 0, ...base }
    const billing = await deps.billing()
    if (!billing) throw new Error('This company has AI credit, but this server has no EUR billing (EE_AI_BILLING_*), so its use cannot be counted.')
    const since = invoicedEur(await deps.usdSince(dayAfter(s.usedThroughDay)), billing)
    const leftEur = Math.max(0, round6(base.paidEur - s.usedEur - since))
    if (s.dataUsedEur === undefined) return { leftEur, ...base }
    // One balance, two lines: SEO data is part of usedEur; AI is the rest plus this server's count since.
    const aiSettled = round6(s.usedEur - s.dataUsedEur)
    if (aiSettled < 0) throw new Error(`The hosting's credit statement says SEO data took €${s.dataUsedEur}, more than everything used (€${s.usedEur}).`)
    return { leftEur, ...base, aiUsedEur: round6(aiSettled + since), dataUsedEur: s.dataUsedEur }
  }

  return {
    refresh,
    /**
     * Keeps a statement the hosting sent with another answer (each DataForSEO call through eigenEnterprise
     * Cloud brings the fresh one, src/lib/server/seo-data/dataforseo.ts), as refresh() keeps its own.
     */
    keep,
    /** The credit now; null = this company is not prepaid (billed by contract). */
    async current(): Promise<AiCreditView | null> {
      if (!deps.config()) return null
      const due = () => deps.now().getTime() - lastTry >= RETRY_MS
      let stored = await deps.read()
      if (!stored && due()) {
        await tryRefresh()
        stored = await deps.read()
      }
      if (!stored) return { leftEur: 0, paidEur: 0, stepEuros: 5, minEuros: 5, maxEuros: 500 }
      if (!stored.statement.prepaid) {
        if (deps.now().getTime() - Date.parse(stored.fetchedAt) > STALE_MS && due()) void tryRefresh()
        return null
      }
      const now = await view(stored.statement)
      if (now.leftEur > 0) {
        if (deps.now().getTime() - Date.parse(stored.fetchedAt) > STALE_MS && due()) void tryRefresh()
        return now
      }
      if (!due()) return now
      await tryRefresh()
      const again = (await deps.read())!.statement
      return again.prepaid ? view(again) : null
    },
    /** The owner pressed "pay €n now". The same requestId never charges twice, so a lost answer is asked for again with it. */
    async buy(input: { euros: number; requestId: string; confirmedBy: string }): Promise<CreditPurchaseResult> {
      const res = await request('/purchase', { method: 'POST', body: JSON.stringify(input) }, BUY_TIMEOUT_MS)
      const body: unknown = await res.json().catch(() => null)
      if (res.status === 200 || res.status === 202) {
        const ok = (res.status === 202 ? confirmAnswer : answer).safeParse(body)
        if (!ok.success || !ok.data.credit.prepaid) throw new Error('the hosting answered the purchase without a credit')
        await keep(ok.data.credit)
        const credit = await view(ok.data.credit)
        return 'confirmUrl' in ok.data ? { state: 'confirm', confirmUrl: ok.data.confirmUrl as string, credit } : { state: 'paid', credit }
      }
      const why = refusal.safeParse(body)
      if (res.status === 402 && why.success) return why.data.error === 'payment_due' ? { state: 'payment_due' } : { state: 'declined', reason: why.data.reason ?? '' }
      throw new Error(`the hosting refused the purchase (${res.status}${why.success ? `, ${why.data.error}` : ''})`)
    },
  }
}
