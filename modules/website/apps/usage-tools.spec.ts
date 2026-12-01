import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'
import type { AppUsage } from '$lib/server/ee/usage'
import { fetchAppUsage } from '$lib/server/ee/usage'
import { AppUserError } from './contract'
import { InMemoryServiceStore } from './store'
import { APP_USAGE_TOOL, createUsageTools } from './usage-tools'

const ctx: ToolContext = {
  principal: { id: 'u1', kind: 'human', roles: ['admin'] },
  requestId: 'r',
}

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

async function setup(usage: (n: string) => Promise<AppUsage>) {
  const services = new InMemoryServiceStore()
  await services.upsert({
    name: 'shop',
    kind: 'web',
    repoFullName: 'kindred/shop',
    branch: 'main',
    repoId: null,
    authKind: 'public',
    autoDeploy: false,
    createdBy: 'human:u1',
  })
  const [tool] = createUsageTools({ usage, services })
  return (input: unknown) => tool.handler(ctx, input)
}

describe('website.app_usage (wish 2e591a0e)', () => {
  it('is an admin/agent read', () => {
    const [tool] = createUsageTools({
      usage: async () => sample,
      services: new InMemoryServiceStore(),
    })
    expect(tool.name).toBe(APP_USAGE_TOOL)
    expect(tool.auditClass).toBe('read')
    expect(tool.permission.roles).toEqual(['admin', 'agent'])
  })

  it("returns ee's figures unchanged, unavailable ones with their reason", async () => {
    const run = await setup(async () => sample)
    expect(await run({ name: 'shop' })).toEqual(sample)
  })

  it('refuses an unknown app', async () => {
    const run = await setup(async () => sample)
    await expect(run({ name: 'nope' })).rejects.toThrow(AppUserError)
  })

  it('says plainly when ee is unreachable or fails', async () => {
    const down = await setup(async () => Promise.reject(new SubstrateUnavailableError('ENOENT')))
    await expect(down({ name: 'shop' })).rejects.toThrow(/not reachable/)
    const fail = await setup(async () => Promise.reject(new SubstrateError(500, 'boom')))
    await expect(fail({ name: 'shop' })).rejects.toThrow(/boom/)
  })
})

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
