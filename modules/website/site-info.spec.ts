import { describe, expect, it } from 'vitest'
import { siteOrigin } from './site-info'
import { InMemoryWebsiteStore } from './store'
import { createWebsiteTools, eeSiteHost } from './tools'

const ctx = {
  principal: { id: 'p1', kind: 'agent' as const, roles: ['agent'] },
  requestId: 'r1',
}

describe('siteOrigin', () => {
  it('normalizes the configured console origin', () => {
    expect(siteOrigin('https://os.ee.localhost/')).toBe('https://os.ee.localhost')
    expect(siteOrigin('os.example.com')).toBe('https://os.example.com')
  })
  it('fails loud when no origin is configured', () => {
    expect(() => siteOrigin(undefined)).toThrow(/ORIGIN/)
    expect(() => siteOrigin('  ')).toThrow(/ORIGIN/)
  })
})

describe('website.site_info', () => {
  it('is a read tool returning absolute URLs for every page', async () => {
    const store = new InMemoryWebsiteStore()
    await store.createPage({ slug: 'home', title: 'Home', body: 'x', visibility: 'public' })
    await store.createPage({ slug: 'about', title: 'About', body: 'y' })
    const tool = createWebsiteTools({ store, origin: () => 'https://os.ee.localhost', siteHost: async () => null }).find(
      (t) => t.name === 'website.site_info',
    )
    expect(tool?.auditClass).toBe('read')
    const result = (await tool!.handler(ctx, {})) as {
      url: string
      pages: { slug: string; title: string; status: string; url: string }[]
    }
    expect(result.url).toBe('https://os.ee.localhost/s')
    expect(result.pages.sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
      { slug: 'about', title: 'About', status: 'draft', url: 'https://os.ee.localhost/s/about' },
      { slug: 'home', title: 'Home', status: 'published', url: 'https://os.ee.localhost/s/home' },
    ])
  })

  it('url-encodes slugs', async () => {
    const store = new InMemoryWebsiteStore()
    await store.createPage({ slug: 'a b', title: 'T', body: 'x' })
    const tool = createWebsiteTools({ store, origin: () => 'https://h.test', siteHost: async () => null }).find(
      (t) => t.name === 'website.site_info',
    )!
    const result = (await tool.handler(ctx, {})) as { pages: { url: string }[] }
    expect(result.pages[0]?.url).toBe('https://h.test/s/a%20b')
  })

  it('production site host: the live host serving the site, never an unserved www. publicHost (same rule as Website › Site)', async () => {
    const host = (name: string, live: boolean) => ({
      host: name,
      shows: { kind: 'site' },
      records: live ? [] : [{ status: 'missing' }],
      claim: null,
      certificate: null,
    })
    const list = (hosts: unknown[]) =>
      (async () => ({ domains: [{ hosts }], errors: [] })) as never
    const status = async () => ({
      settings: { publicHost: 'www.one.eigenenterprise.app', consoleHost: 'os.one.eigenenterprise.app' },
    })
    await expect(
      eeSiteHost(ctx, {
        status,
        domainsList: list([host('www.one.eigenenterprise.app', false), host('one.eigenenterprise.app', true)]),
      }),
    ).resolves.toBe('one.eigenenterprise.app')
    await expect(
      eeSiteHost(ctx, { status, domainsList: list([host('www.one.eigenenterprise.app', false)]) }),
    ).resolves.toBeNull()
    await expect(
      eeSiteHost(ctx, {
        status,
        domainsList: (async () => ({ domains: [], errors: [{ source: 'server', error: 'ee down' }] })) as never,
      }),
    ).rejects.toThrow(/ee down/)
  })

  it("with its own domain: the site and published pages link there, drafts stay on the console", async () => {
    const store = new InMemoryWebsiteStore()
    await store.createPage({ slug: 'home', title: 'Home', body: 'x', visibility: 'public' })
    await store.createPage({ slug: 'about', title: 'About', body: 'y' })
    const tool = createWebsiteTools({
      store,
      origin: () => 'https://one.eigenenterprise.app',
      siteHost: async () => 'eigenenterprise.app',
    }).find((t) => t.name === 'website.site_info')!
    const result = (await tool.handler(ctx, {})) as { url: string; pages: { slug: string; url: string }[] }
    expect(result.url).toBe('https://eigenenterprise.app/s')
    expect(Object.fromEntries(result.pages.map((p) => [p.slug, p.url]))).toEqual({
      home: 'https://eigenenterprise.app/s/home',
      about: 'https://one.eigenenterprise.app/s/about',
    })
  })
})
