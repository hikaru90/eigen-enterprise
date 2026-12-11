import { describe, expect, it } from 'vitest'
import { fetchAppUsage, type AppUsage } from './usage'

// Moved from modules/website/apps/usage-tools.spec.ts when website went onto the SDK (the client is the core's).
const sample: AppUsage = {
  workload: 'shop',
  unit: 'ee-shop-a.service',
  state: 'active',
  since: 'Mon 2026-12-01 09:00:00 UTC',
  memory: {
    current: { available: true, bytes: 1024 },
    peak: { available: false, reason: 'needs systemd 255+' },
  },
  network: { ingress: { available: true, bytes: 10 }, egress: { available: true, bytes: 20 } },
  readAt: '2026-12-01T10:00:00.000Z',
}

describe('fetchAppUsage', () => {
  it('GETs /v1/usage/<name> and returns the usage', async () => {
    const seen: string[] = []
    const u = await fetchAppUsage('shop', async (m, p) => {
      seen.push(`${m} ${p}`)
      return { status: 200, data: { usage: sample } }
    })
    expect(seen).toEqual(['GET /v1/usage/shop'])
    expect(u).toEqual(sample)
  })

  it("throws ee's problem detail", async () => {
    await expect(
      fetchAppUsage('shop', async () => ({
        status: 404,
        data: { type: 'urn:ee:not_found', detail: 'no workload' },
      })),
    ).rejects.toThrow('no workload')
  })
})
