import { describe, expect, it, vi } from 'vitest'
import type { CreditStatement } from '$lib/ai-usage/credit'
import { createAiCredit, RETRY_MS, STALE_MS, type StoredStatement } from './credit'

const terms = { stepEuros: 5, minEuros: 5, maxEuros: 500 }
const paid = (over: Partial<Extract<CreditStatement, { prepaid: true }>> = {}): CreditStatement => ({ prepaid: true, paidCents: 1000, usedEur: 3, usedThroughDay: '2026-12-06', ...terms, ...over })

function setup(input: { stored?: CreditStatement | null; hosting?: () => Response | Promise<Response>; usd?: number; billing?: null; config?: null } = {}) {
  let now = Date.parse('2026-12-08T12:00:00Z')
  let stored: StoredStatement | null = input.stored ? { statement: input.stored, fetchedAt: new Date(now).toISOString() } : null
  const asked: string[] = []
  const usdAsked: string[] = []
  const state = { usd: input.usd ?? 0, hosting: input.hosting ?? (() => Response.json({ error: 'down' }, { status: 502 })) }
  const credit = createAiCredit({
    config: () => (input.config === null ? null : { apiBase: 'https://cloud.test', token: 'tok' }),
    fetch: (async (url: string, init: RequestInit) => {
      asked.push(`${init.method} ${url} ${(init.headers as Record<string, string>).authorization} ${init.body ?? ''}`.trim())
      return state.hosting()
    }) as unknown as typeof fetch,
    read: async () => stored,
    write: async (s) => void (stored = s),
    billing: async () => (input.billing === null ? null : { currency: 'EUR', markup: 1.2, usdToEur: 1, rateDay: '2026-12-07' }),
    usdSince: async (since) => (usdAsked.push(since.toISOString()), state.usd),
    now: () => new Date(now),
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  return { credit, asked, usdAsked, state, advance: (ms: number) => void (now += ms), stored: () => stored }
}

describe('what is left', () => {
  it('paid, less what the hosting settled, less our own calls since the day after', async () => {
    const s = setup({ stored: paid(), usd: 2 })
    expect(await s.credit.current()).toEqual({ leftEur: 4.6, paidEur: 10, ...terms }) // 10 − 3 − 2×1.2
    expect(s.usdAsked).toEqual(['2026-12-07T00:00:00.000Z'])
    expect(s.asked).toEqual([])
    s.state.usd = 99
    expect(await s.credit.current()).toMatchObject({ leftEur: 0 })
  })

  it('nothing known yet and the hosting does not answer: no credit, never unlimited, and it is not asked on every call', async () => {
    const s = setup()
    expect(await s.credit.current()).toMatchObject({ leftEur: 0, paidEur: 0 })
    await s.credit.current()
    expect(s.asked).toEqual(['GET https://cloud.test/api/ai-credit/v1 Bearer tok'])
    s.advance(RETRY_MS)
    s.state.hosting = () => Response.json({ credit: paid() })
    expect(await s.credit.current()).toMatchObject({ leftEur: 7 })
  })

  it('used up: the hosting is asked whether more was bought, at most every half minute', async () => {
    const s = setup({ stored: paid({ usedEur: 10 }) })
    expect(await s.credit.current()).toMatchObject({ leftEur: 0 })
    await s.credit.current()
    expect(s.asked).toHaveLength(1)
    s.advance(RETRY_MS)
    s.state.hosting = () => Response.json({ credit: paid({ usedEur: 10, paidCents: 1500 }) })
    expect(await s.credit.current()).toMatchObject({ leftEur: 5 })
  })

  it('the hosting is down with credit left: AI goes on, counted here', async () => {
    const s = setup({ stored: paid() })
    s.advance(STALE_MS + 1)
    expect(await s.credit.current()).toMatchObject({ leftEur: 7 })
    await vi.waitFor(() => expect(s.asked).toHaveLength(1))
  })

  it('billed by contract, or not connected: no credit to show; credit that cannot be counted fails loud', async () => {
    expect(await setup({ stored: { prepaid: false } }).credit.current()).toBeNull()
    expect(await setup({ config: null }).credit.current()).toBeNull()
    await expect(setup({ stored: paid(), billing: null }).credit.current()).rejects.toThrow(/EE_AI_BILLING_/)
  })
})

describe('buying', () => {
  const order = { euros: 10, requestId: '7f1c0c1e-6d0f-4a68-9d4e-0a2b3c4d5e6f', confirmedBy: 'o@acme.test' }
  it('paid: the credit counts at once', async () => {
    const s = setup({ hosting: () => Response.json({ credit: paid({ usedEur: 0 }) }) })
    expect(await s.credit.buy(order)).toEqual({ state: 'paid', credit: { leftEur: 10, paidEur: 10, ...terms } })
    expect(s.asked).toEqual([`POST https://cloud.test/api/ai-credit/v1/purchase Bearer tok ${JSON.stringify(order)}`])
    expect(await s.credit.current()).toMatchObject({ leftEur: 10 })
  })
  it('the bank wants the owner; declined; an open invoice; anything else throws', async () => {
    const none = paid({ paidCents: 0, usedEur: 0, usedThroughDay: null })
    const s = setup({ hosting: () => Response.json({ confirmUrl: 'https://invoice.stripe.com/i/1', credit: none }, { status: 202 }) })
    expect(await s.credit.buy(order)).toMatchObject({ state: 'confirm', confirmUrl: 'https://invoice.stripe.com/i/1', credit: { leftEur: 0 } })
    s.state.hosting = () => Response.json({ error: 'declined', reason: 'Your card was declined.' }, { status: 402 })
    expect(await s.credit.buy(order)).toEqual({ state: 'declined', reason: 'Your card was declined.' })
    s.state.hosting = () => Response.json({ error: 'payment_due' }, { status: 402 })
    expect(await s.credit.buy(order)).toEqual({ state: 'payment_due' })
    s.state.hosting = () => Response.json({ error: 'not_prepaid' }, { status: 409 })
    await expect(s.credit.buy(order)).rejects.toThrow(/409, not_prepaid/)
  })
})

describe('SEO data from the same credit (plan/phase-seo-modules.md §3.3)', () => {
  it('one balance, two lines: SEO data is part of what the hosting counted, AI is the rest plus our own calls since', async () => {
    const s = setup({ stored: paid({ usedEur: 3, dataUsedEur: 1 }), usd: 2 })
    expect(await s.credit.current()).toEqual({ leftEur: 4.6, paidEur: 10, ...terms, aiUsedEur: 4.4, dataUsedEur: 1 }) // AI 3 − 1 + 2×1.2
  })

  it('without dataUsedEur from the hosting there are no lines, as before', async () => {
    expect(await setup({ stored: paid(), usd: 2 }).credit.current()).toEqual({ leftEur: 4.6, paidEur: 10, ...terms })
  })

  it('a statement whose SEO data is more than everything used fails loud', async () => {
    await expect(setup({ stored: paid({ usedEur: 1, dataUsedEur: 2 }) }).credit.current()).rejects.toThrow(/more than everything used/)
  })

  it('a statement a DataForSEO call brought is kept like a refreshed one, so the view is current at once', async () => {
    const s = setup({ stored: paid() })
    await s.credit.keep(paid({ usedEur: 4, dataUsedEur: 1 }))
    expect(await s.credit.current()).toEqual({ leftEur: 6, paidEur: 10, ...terms, aiUsedEur: 3, dataUsedEur: 1 })
    expect(s.stored()?.statement).toMatchObject({ dataUsedEur: 1 })
    expect(s.asked).toEqual([])
  })
})
