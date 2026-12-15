import { describe, expect, it, vi } from 'vitest'
import type { CreditStatement } from '$lib/ai-usage/credit'
import { hostedDataForSeoRefusalOf, HostedDataForSeoRefusal } from '../../../../contracts/sdk/official/hosting'
import { createHostedDataForSeo, HOSTED_DATAFORSEO_REASONS, SEND_TIMEOUT_MS } from './dataforseo'

const statement: CreditStatement = { prepaid: true, paidCents: 1000, usedEur: 3.5, dataUsedEur: 0.5, usedThroughDay: '2026-12-14', stepEuros: 5, minEuros: 5, maxEuros: 500 }

function setup(input: { cloud?: () => Response | Promise<Response>; config?: null; keep?: (s: CreditStatement) => Promise<void> } = {}) {
  const asked: Array<{ url: string; method: string; authorization: string; body: unknown; timeout: boolean }> = []
  const kept: CreditStatement[] = []
  const service = createHostedDataForSeo({
    config: () => (input.config === null ? null : { apiBase: 'https://cloud.test', token: 'box-token' }),
    fetch: (async (url: string, init: RequestInit) => {
      asked.push({
        url,
        method: String(init.method),
        authorization: (init.headers as Record<string, string>).authorization,
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
        timeout: init.signal instanceof AbortSignal,
      })
      return (input.cloud ?? (() => Response.json({ error: 'upstream' }, { status: 502 })))()
    }) as unknown as typeof fetch,
    keepCredit: input.keep ?? (async (s) => void kept.push(s)),
  })
  return { service, asked, kept }
}

describe('available', () => {
  it('asks the Cloud with the box token and answers its price', async () => {
    const s = setup({ cloud: () => Response.json({ available: true, markup: 1.2, usdToEur: 0.92 }) })
    expect(await s.service.available()).toEqual({ ok: true, markup: 1.2, usdToEur: 0.92 })
    expect(s.asked).toEqual([{ url: 'https://cloud.test/api/seo-data/v1/dataforseo', method: 'GET', authorization: 'Bearer box-token', body: undefined, timeout: true }])
  })

  it('self-hosted (no hosting connection): not_hosted, and the Cloud is never asked', async () => {
    const s = setup({ config: null })
    expect(await s.service.available()).toEqual({ ok: false, code: 'not_hosted', reason: HOSTED_DATAFORSEO_REASONS.not_hosted })
    expect(s.asked).toEqual([])
  })

  it.each([
    [401, {}, 'unauthorized'],
    [403, { error: 'not_included' }, 'not_included'],
    [402, { error: 'out_of_credit' }, 'out_of_credit'],
    [402, { error: 'payment_due' }, 'payment_due'],
    [503, { error: 'not_configured' }, 'not_configured'],
    [503, { error: 'no_rate' }, 'no_rate'],
  ] as const)('the Cloud refuses %i %j: ok false with the code and its sentence', async (status, body, code) => {
    const s = setup({ cloud: () => Response.json(body, { status }) })
    expect(await s.service.available()).toEqual({ ok: false, code, reason: HOSTED_DATAFORSEO_REASONS[code] })
  })

  it('an answer outside the wire, or no Cloud at all, fails loud', async () => {
    await expect(setup({ cloud: () => Response.json({ available: true }) }).service.available()).rejects.toThrow(/without its price/)
    await expect(setup({ cloud: () => Response.json({ error: 'teapot' }, { status: 418 }) }).service.available()).rejects.toThrow(/out of contract \(418, teapot\)/)
    await expect(setup({ cloud: () => Promise.reject(new TypeError('fetch failed')) }).service.available()).rejects.toThrow(/could not be reached.*fetch failed/)
  })
})

describe('send', () => {
  const envelope = { status_code: 20000, cost: 0.0101, tasks: [] }
  const paid = () => Response.json({ status: 200, envelope, costUsd: 0.0101, chargedEur: 0.0112, credit: statement })

  it('passes the request on, answers DataForSEO’s answer and the charge, and keeps the fresh credit statement', async () => {
    const s = setup({ cloud: paid })
    const req = { method: 'POST' as const, path: '/v3/dataforseo_labs/google/keyword_ideas/live', body: [{ keywords: ['seo'] }] }
    expect(await s.service.send(req)).toEqual({ status: 200, envelope, costUsd: 0.0101, chargedEur: 0.0112 })
    expect(s.asked).toEqual([{ url: 'https://cloud.test/api/seo-data/v1/dataforseo', method: 'POST', authorization: 'Bearer box-token', body: req, timeout: true }])
    expect(s.kept).toEqual([statement])
  })

  it('a GET carries no body on the wire', async () => {
    const s = setup({ cloud: paid })
    await s.service.send({ method: 'GET', path: '/v3/serp/google/organic/tasks_ready' })
    expect(s.asked[0]?.body).toEqual({ method: 'GET', path: '/v3/serp/google/organic/tasks_ready' })
  })

  it.each([
    [401, {}, 'unauthorized'],
    [400, { error: 'path_not_allowed' }, 'path_not_allowed'],
    [400, { error: 'bad_request' }, 'bad_request'],
    [403, { error: 'not_included' }, 'not_included'],
    [402, { error: 'out_of_credit' }, 'out_of_credit'],
    [402, { error: 'payment_due' }, 'payment_due'],
    [503, { error: 'not_configured' }, 'not_configured'],
    [503, { error: 'no_rate' }, 'no_rate'],
    [502, { error: 'upstream' }, 'upstream'],
  ] as const)('a refusal %i %j throws its code, readable across bundles; nothing is kept', async (status, body, code) => {
    const s = setup({ cloud: () => Response.json(body, { status }) })
    const err = await s.service.send({ method: 'GET', path: '/v3/serp/google/organic/tasks_ready' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HostedDataForSeoRefusal)
    expect(hostedDataForSeoRefusalOf(err)).toEqual({ code, reason: HOSTED_DATAFORSEO_REASONS[code] })
    expect(s.kept).toEqual([])
  })

  it('self-hosted: not_hosted, and the Cloud is never asked', async () => {
    const s = setup({ config: null })
    const err = await s.service.send({ method: 'GET', path: '/v3/serp/google/organic/tasks_ready' }).catch((e: unknown) => e)
    expect(hostedDataForSeoRefusalOf(err)?.code).toBe('not_hosted')
    expect(s.asked).toEqual([])
  })

  it('an answer without the charge or the credit fails loud', async () => {
    const s = setup({ cloud: () => Response.json({ status: 200, envelope, costUsd: 0.01 }) })
    await expect(s.service.send({ method: 'GET', path: '/v3/x' })).rejects.toThrow(/without DataForSEO’s answer, its cost or the credit/)
    expect(hostedDataForSeoRefusalOf(await s.service.send({ method: 'GET', path: '/v3/x' }).catch((e: unknown) => e))).toBeNull()
  })

  it('a paid answer is handed back even when its credit statement cannot be kept (logged), so it is not paid twice', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const s = setup({ cloud: paid, keep: async () => Promise.reject(new Error('db down')) })
    expect(await s.service.send({ method: 'GET', path: '/v3/x' })).toMatchObject({ chargedEur: 0.0112 })
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/could not be kept: db down/))
    log.mockRestore()
  })

  it('refuses a request that is not GET/POST or has no path before asking the Cloud', async () => {
    const s = setup({ cloud: paid })
    await expect(s.service.send({ method: 'PUT' as 'GET', path: '/v3/x' })).rejects.toThrow(/GET or POST/)
    await expect(s.service.send({ method: 'GET', path: ' ' })).rejects.toThrow(/needs its path/)
    expect(s.asked).toEqual([])
  })

  it('waits long enough for a live DataForSEO call', () => {
    expect(SEND_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000)
  })
})

describe('hostedDataForSeoRefusalOf', () => {
  it('reads the shape, not the class: a module bundle’s own copy of the class reads the host’s error', () => {
    const foreign = Object.assign(new Error('The credit is used up.'), { name: 'HostedDataForSeoRefusal', code: 'out_of_credit' })
    expect(hostedDataForSeoRefusalOf(foreign)).toEqual({ code: 'out_of_credit', reason: 'The credit is used up.' })
    expect(hostedDataForSeoRefusalOf(Object.assign(new Error('x'), { name: 'HostedDataForSeoRefusal', code: 'nope' }))).toBeNull()
    expect(hostedDataForSeoRefusalOf(new Error('x'))).toBeNull()
    expect(hostedDataForSeoRefusalOf('out_of_credit')).toBeNull()
  })
})
