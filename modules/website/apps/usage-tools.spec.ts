import { describe, expect, it } from 'vitest'
import type { ToolContext } from 'eigen-sdk/official'
import { FakeEeError as SubstrateError, FakeEeUnavailableError as SubstrateUnavailableError, fakeEeFailureOf } from './testing'
import { AppUserError } from './contract'
import { InMemoryServiceStore } from './store'
import { APP_USAGE_TOOL, createUsageTools, type AppUsage } from './usage-tools'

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
  const [tool] = createUsageTools({ usage, services, eeFailureOf: fakeEeFailureOf })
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
