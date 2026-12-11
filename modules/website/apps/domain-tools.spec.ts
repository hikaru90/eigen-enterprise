import type { NewService } from './store'
import { describe, expect, it, vi } from 'vitest'
import { bindTestHost, TestToolError as KernelError } from 'eigen-sdk/official/test-kernel'

// toolError throws the test kernel's TestToolError (named KernelError, carrying the code).
bindTestHost()
import type { ToolContext, ToolDescriptor } from 'eigen-sdk/official'
import type { EeStatusView as EeStatus } from 'eigen-sdk/official'
import { createDomainTools, type DomainEe } from './domain-tools'
import { InMemoryServiceStore } from './store'
import { FakeEe, fakeServerDeps } from './testing'

/**
 * D-W2 (plan/phase-website-apps-ux.md): domain assignment is per app. The
 * human-only tools are thin calls to the domains rule (plan/domains-one-claim.md
 * D2): a host that showed the company site or another app switches to this app
 * and the answer says so; the console and calls hosts are refused. An app's
 * addresses are ee's routes (no copy in website_services).
 */

const human: ToolContext = {
  principal: { id: 'u1', kind: 'human', roles: ['admin'] },
  requestId: 'r',
}
const agent: ToolContext = {
  principal: { id: 'agent-1', kind: 'agent', roles: ['admin', 'agent'] },
  requestId: 'r',
}

/** FakeEe plus the one verb the domain tools need that apps' seam leaves out. */
class DomainFakeEe extends FakeEe implements DomainEe {
  removed: Array<{ host: string; author: string }> = []
  publicHost: string | null = null
  override async status(): Promise<EeStatus> {
    const s = await super.status()
    return { ...s, settings: { ...s.settings, publicHost: this.publicHost } }
  }
  override async addDomain(i: Parameters<DomainEe['addDomain']>[0]) {
    // ee moves an existing host rather than creating duplicate routes.
    this.routes = this.routes.filter((r) => r.host !== i.host)
    return super.addDomain(i)
  }
  async removeDomain(i: { host: string; author: string }) {
    this.calls.push({ verb: 'removeDomain', input: i })
    this.removed.push(i)
    this.routes = this.routes.filter((r) => r.host !== i.host)
    return { rev: 's4', reconcileError: null }
  }
}

const shop: NewService = {
  name: 'shop',
  kind: 'web',
  repoFullName: 'kindred/shop',
  branch: 'main',
  repoId: null,
  authKind: 'public',
  autoDeploy: false,
  createdBy: 'human:u1',
}

async function setup(services: NewService[] = [shop], extraRoutes: EeStatus['routes'] = []) {
  const ee = new DomainFakeEe()
  ee.routes = [
    { host: 'os.ee.localhost', workload: 'os' },
    { host: 'shop.ee.localhost', workload: 'shop' },
    ...extraRoutes,
  ]
  const store = new InMemoryServiceStore()
  for (const s of services) await store.upsert(s)
  const tools = createDomainTools({ ee, services: store, ...fakeServerDeps() })
  const tool = (name: string) => tools.find((t) => t.name === name) as ToolDescriptor
  const run = (name: string, input: unknown, ctx = human) => tool(name).handler(ctx, input)
  return { ee, store, run }
}

describe('website.app_domain_set', () => {
  it('adds a host to the app (role app, human author) and returns the domains from status', async () => {
    const { ee, store, run } = await setup()
    const out = (await run('website.app_domain_set', {
      name: 'shop',
      host: 'shop.kindred.dev',
    })) as { host: string; domains: string[] }
    expect(out).toEqual({
      host: 'shop.kindred.dev',
      domains: ['shop.ee.localhost', 'shop.kindred.dev'],
      message: 'shop.kindred.dev now shows the app shop.',
    })
    expect(ee.calls).toContainEqual({
      verb: 'addDomain',
      input: { host: 'shop.kindred.dev', workload: 'shop', role: 'app', author: 'human:u1' },
    })
    expect(store.rows.get('shop')).not.toHaveProperty('host')
  })

  it('replace: adds the new host before removing the old one', async () => {
    const { ee, run } = await setup()
    const out = (await run('website.app_domain_set', {
      name: 'shop',
      host: 'shop.kindred.dev',
      replace: 'shop.ee.localhost',
    })) as { host: string; domains: string[] }
    expect(out).toEqual({
      host: 'shop.kindred.dev',
      domains: ['shop.kindred.dev'],
      message: 'shop.kindred.dev now shows the app shop. shop.ee.localhost no longer shows the app shop.',
    })
    expect(ee.removed).toEqual([{ host: 'shop.ee.localhost', author: 'human:u1' }])
    expect(ee.calls.map((c) => c.verb)).toEqual(['addDomain', 'removeDomain'])
  })

  it('keeps the working address when adding its replacement fails', async () => {
    const { ee, run } = await setup()
    vi.spyOn(ee, 'addDomain').mockRejectedValue(new Error('edge unavailable'))
    await expect(
      run('website.app_domain_set', {
        name: 'shop',
        host: 'shop.kindred.dev',
        replace: 'shop.ee.localhost',
      }),
    ).rejects.toThrow('edge unavailable')
    expect(ee.removed).toEqual([])
    expect(ee.routes).toContainEqual({ host: 'shop.ee.localhost', workload: 'shop' })
  })

  it('keeps the old address when the server cannot apply the replacement route', async () => {
    const { ee, run } = await setup()
    vi.spyOn(ee, 'addDomain').mockResolvedValue({
      rev: 's5',
      reconcileError: 'Caddy rejected route',
      replaced: null,
    })
    await expect(
      run('website.app_domain_set', {
        name: 'shop',
        host: 'shop.kindred.dev',
        replace: 'shop.ee.localhost',
      }),
    ).rejects.toThrow(/could not apply.*previous address remains/i)
    expect(ee.removed).toEqual([])
  })

  it('saving the same address never removes its route', async () => {
    const { ee, run } = await setup()
    const out = await run('website.app_domain_set', {
      name: 'shop',
      host: 'shop.ee.localhost',
      replace: 'shop.ee.localhost',
    })
    expect(ee.removed).toEqual([])
    expect(out).toMatchObject({ domains: ['shop.ee.localhost'] })
  })

  it('refuses a host that serves the console', async () => {
    const { ee, run } = await setup()
    await expect(
      run('website.app_domain_set', { name: 'shop', host: 'os.ee.localhost' }),
    ).rejects.toThrow(/os\.ee\.localhost shows the console/)
    expect(ee.calls).toEqual([])
  })

  it('a host that showed the company site switches to the app, and says so', async () => {
    const { ee, run } = await setup([shop], [{ host: 'www.kindred.dev', workload: 'os' }])
    ee.publicHost = 'www.kindred.dev'
    const out = await run('website.app_domain_set', { name: 'shop', host: 'www.kindred.dev' })
    expect(out).toMatchObject({ message: 'www.kindred.dev now shows the app shop instead of the company website.' })
    expect(ee.calls.map((c) => c.verb)).toEqual(['addDomain'])
  })

  it('a host another app showed switches too, naming that app', async () => {
    const { run } = await setup([shop], [{ host: 'api.kindred.dev', workload: 'blog' }])
    const out = await run('website.app_domain_set', { name: 'shop', host: 'api.kindred.dev' })
    expect(out).toMatchObject({
      message: 'api.kindred.dev now shows the app shop instead of the app blog.',
      domains: ['shop.ee.localhost', 'api.kindred.dev'],
    })
  })

  it('an earlier console address (ee bootstrap --console-host keeps it) switches to the app and the answer says so', async () => {
    const { ee, run } = await setup([shop], [{ host: 'old-console.kindred.dev', workload: 'os' }])
    const out = await run('website.app_domain_set', { name: 'shop', host: 'old-console.kindred.dev' })
    expect(out).toMatchObject({
      host: 'old-console.kindred.dev',
      message: 'old-console.kindred.dev now shows the app shop instead of the console.',
    })
    expect(ee.routes).toContainEqual({ host: 'old-console.kindred.dev', workload: 'shop' })
    expect(ee.routes).toContainEqual({ host: 'os.ee.localhost', workload: 'os' })
  })

  it('refuses to replace a host the app does not own', async () => {
    const { ee, run } = await setup([shop], [{ host: 'api.kindred.dev', workload: 'blog' }])
    await expect(
      run('website.app_domain_set', {
        name: 'shop',
        host: 'shop.kindred.dev',
        replace: 'api.kindred.dev',
      }),
    ).rejects.toThrow(/api\.kindred\.dev.*not.*address of shop/)
    expect(ee.calls).toEqual([])
  })

  it('refuses to replace a host that has no route at all', async () => {
    const { ee, run } = await setup()
    await expect(
      run('website.app_domain_set', {
        name: 'shop',
        host: 'shop.kindred.dev',
        replace: 'ghost.kindred.dev',
      }),
    ).rejects.toThrow(/ghost\.kindred\.dev/)
    expect(ee.calls).toEqual([])
  })

  it("re-pointing one of the app's own hosts at it again changes nothing and says so", async () => {
    const { ee, run } = await setup()
    const out = (await run('website.app_domain_set', {
      name: 'shop',
      host: 'shop.ee.localhost',
    })) as { host: string; domains: string[]; message: string }
    expect(out.domains).toContain('shop.ee.localhost')
    expect(out.message).toBe('shop.ee.localhost already shows the app shop.')
    expect(ee.calls).toEqual([])
  })

  it('there is no app with that name', async () => {
    const { run } = await setup()
    await expect(
      run('website.app_domain_set', { name: 'ghost', host: 'ghost.kindred.dev' }),
    ).rejects.toThrow('There is no app called ghost.')
  })

  it('an agent principal is denied (D11: human only)', async () => {
    const { ee, run } = await setup()
    await expect(
      run('website.app_domain_set', { name: 'shop', host: 'shop.kindred.dev' }, agent),
    ).rejects.toMatchObject({ code: 'permission_denied' })
    expect(ee.calls).toEqual([])
  })
})

describe('website.app_domain_remove', () => {
  it("removes one of the app's hosts and says what it no longer shows", async () => {
    const { ee, run } = await setup()
    ee.routes = [...ee.routes, { host: 'shop.kindred.dev', workload: 'shop' }]
    const out = (await run('website.app_domain_remove', {
      name: 'shop',
      host: 'shop.kindred.dev',
    })) as { host: string; domains: string[] }
    expect(out).toEqual({
      host: 'shop.kindred.dev',
      domains: ['shop.ee.localhost'],
      message: 'shop.kindred.dev no longer shows the app shop.',
    })
    expect(ee.removed).toEqual([{ host: 'shop.kindred.dev', author: 'human:u1' }])
  })

  it('refuses to remove the last address of a web app', async () => {
    const { ee, run } = await setup()
    await expect(
      run('website.app_domain_remove', { name: 'shop', host: 'shop.ee.localhost' }),
    ).rejects.toThrow('A web app needs one address; change it instead of removing it')
    expect(ee.calls).toEqual([])
  })

  it('a back-end service may lose its only route (the web rule does not apply)', async () => {
    const worker: NewService = {
      ...shop,
      name: 'worker',
      kind: 'backend',
    }
    const { ee, run } = await setup([worker], [])
    ee.routes = [
      { host: 'os.ee.localhost', workload: 'os' },
      { host: 'worker.kindred.dev', workload: 'worker' },
    ]
    const out = (await run('website.app_domain_remove', {
      name: 'worker',
      host: 'worker.kindred.dev',
    })) as { host: string; domains: string[] }
    expect(out.domains).toEqual([])
    expect(ee.removed).toHaveLength(1)
  })

  it("refuses a host that is not this app's", async () => {
    const { ee, run } = await setup([shop], [{ host: 'api.kindred.dev', workload: 'blog' }])
    await expect(
      run('website.app_domain_remove', { name: 'shop', host: 'api.kindred.dev' }),
    ).rejects.toThrow(/api\.kindred\.dev/)
    await expect(
      run('website.app_domain_remove', { name: 'shop', host: 'ghost.kindred.dev' }),
    ).rejects.toThrow(/ghost\.kindred\.dev/)
    expect(ee.calls).toEqual([])
  })

  it('an agent principal is denied (D11: human only)', async () => {
    const { ee, run } = await setup()
    await expect(
      run('website.app_domain_remove', { name: 'shop', host: 'shop.ee.localhost' }, agent),
    ).rejects.toBeInstanceOf(KernelError)
    expect(ee.calls).toEqual([])
  })
})
