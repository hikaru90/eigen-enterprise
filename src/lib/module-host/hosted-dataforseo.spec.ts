import { describe, expect, it, vi } from 'vitest'
import { hostedDataForSeoOf, type OfficialModuleContext } from '../../../contracts/sdk/official'
import { officialSdkHosting } from './official-sdk'

/** ctx.hosting.dataforseo (coreApi 1.9.0): a module reaches eigenEnterprise's DataForSEO account through the host's pass-through. */

const live = vi.hoisted(() => ({
  available: vi.fn(async () => ({ ok: true as const, markup: 1.2, usdToEur: 0.92 })),
  send: vi.fn<(req: unknown) => Promise<{ status: number; envelope: unknown; costUsd: number; chargedEur: number }>>(async () => ({
    status: 200,
    envelope: { status_code: 20000 },
    costUsd: 0.01,
    chargedEur: 0.011,
  })),
}))

vi.mock('$lib/server/seo-data', () => ({ hostedDataForSeo: live }))

const ctxWith = (hosting: unknown) => ({ moduleId: 'search-console', hosting }) as unknown as OfficialModuleContext

describe('ctx.hosting.dataforseo', () => {
  it('the module asks the host’s pass-through; it is handed no token or config', async () => {
    const dfs = hostedDataForSeoOf(ctxWith(officialSdkHosting()))
    expect(Object.keys(dfs).sort()).toEqual(['available', 'send'])
    expect(await dfs.available()).toEqual({ ok: true, markup: 1.2, usdToEur: 0.92 })
    const req = { method: 'POST' as const, path: '/v3/keywords_data/google_ads/search_volume/live', body: [{ keywords: ['seo'] }] }
    expect(await dfs.send(req)).toMatchObject({ chargedEur: 0.011 })
    expect(live.send).toHaveBeenCalledWith(req)
  })

  it('a core without it (before 1.9.0) fails loud naming the version', () => {
    expect(() => hostedDataForSeoOf(ctxWith({}))).toThrow(/search-console: .*ctx\.hosting\.dataforseo from coreApi 1\.9\.0/)
    expect(() => hostedDataForSeoOf(ctxWith(undefined))).toThrow(/coreApi 1\.9\.0/)
  })
})
