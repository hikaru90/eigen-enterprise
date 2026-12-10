import { describe, expect, it, vi } from 'vitest'
import type { MailAnalyticsService } from '../../../../modules/email/platform/analytics/service'
import { handleAnalytics, type MailAnalyticsApiDeps } from './api-analytics'

/** Owlery's /api/v1/analytics/* server tests, on eigenEnterprise's mail keys. */
function deps(over: Partial<MailAnalyticsApiDeps> = {}) {
  const timeSeries = vi.fn(async (f: unknown) => ({ days: 30, result: [], totalCounts: {}, f }))
  const reputation = vi.fn(async (f: unknown) => ({ delivered: 0, hardBounced: 0, complained: 0, bounceRate: 0, complaintRate: 0, f }))
  const d: MailAnalyticsApiDeps = {
    scopes: async () => ({ mailSend: true, mailManage: false, mailDomain: null }),
    analytics: () => ({ timeSeries, reputation }) as unknown as MailAnalyticsService,
    ...over,
  }
  return { d, timeSeries, reputation }
}
const KEY = { id: 'k1' }
const params = (q: string) => new URLSearchParams(q)

describe('GET /api/mail/analytics/*', () => {
  it('returns the time series (default 30 days, every kind)', async () => {
    const { d, timeSeries } = deps()
    const res = await handleAnalytics(d, { apiKey: KEY, which: 'email-time-series', params: params('') })
    expect(res.status).toBe(200)
    expect(timeSeries).toHaveBeenCalledWith({ kind: 'all', days: 30 })
  })

  it('passes days, kind and sender through', async () => {
    const { d, timeSeries } = deps()
    await handleAnalytics(d, { apiKey: KEY, which: 'email-time-series', params: params('days=7&kind=marketing&sender=a@kindred.com') })
    expect(timeSeries).toHaveBeenCalledWith({ kind: 'marketing', sender: 'a@kindred.com', days: 7 })
  })

  it('returns the reputation metrics', async () => {
    const { d, reputation } = deps()
    const res = await handleAnalytics(d, { apiKey: KEY, which: 'reputation-metrics', params: params('domain=kindred.com') })
    expect(res.status).toBe(200)
    expect(reputation).toHaveBeenCalledWith({ kind: 'all', domain: 'kindred.com' })
  })

  it('refuses a key without the mail scope (403) and unknown parameters (400)', async () => {
    const { d } = deps({ scopes: async () => ({ mailSend: false, mailManage: false, mailDomain: null }) })
    expect((await handleAnalytics(d, { apiKey: KEY, which: 'reputation-metrics', params: params('') })).status).toBe(403)
    const ok = deps().d
    expect((await handleAnalytics(ok, { apiKey: KEY, which: 'email-time-series', params: params('days=14') })).status).toBe(400)
    expect((await handleAnalytics(ok, { apiKey: KEY, which: 'email-time-series', params: params('team=1') })).status).toBe(400)
  })

  it('a key limited to one domain reads only that domain', async () => {
    const { d, timeSeries } = deps({ scopes: async () => ({ mailSend: true, mailManage: false, mailDomain: 'kindred.com' }) })
    await handleAnalytics(d, { apiKey: KEY, which: 'email-time-series', params: params('') })
    expect(timeSeries).toHaveBeenCalledWith({ kind: 'all', domain: 'kindred.com', days: 30 })
    const other = await handleAnalytics(d, { apiKey: KEY, which: 'email-time-series', params: params('domain=other.com') })
    expect(other.status).toBe(403)
    const otherSender = await handleAnalytics(d, { apiKey: KEY, which: 'reputation-metrics', params: params('sender=a@other.com') })
    expect(otherSender.status).toBe(403)
  })
})
