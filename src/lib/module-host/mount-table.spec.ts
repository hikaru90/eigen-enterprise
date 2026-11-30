import type { ModuleRoute, OfficialModuleJson } from '../../../contracts/official-module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearLoadedModules, matchPattern, resolveRoute, setLoadedModule } from './mount-table'

const json = (id: string, mounts: OfficialModuleJson['mounts']): OfficialModuleJson => ({
  format: 'eigen.official-module/1',
  id,
  version: '1.0.0',
  coreApi: '^1.0.0',
  hostSurface: 'a'.repeat(64),
  commit: 'b'.repeat(40),
  mounts,
  css: [],
  migrations: [],
})
const page = (pattern: string): ModuleRoute => ({ pattern, layoutLoads: [], page: { render: () => ({ html: pattern, head: '' }), client: 'x.js' } })
const api = (pattern: string): ModuleRoute => ({ pattern, layoutLoads: [], endpoint: { GET: () => new Response(pattern) } })

function load(id: string, mounts: OfficialModuleJson['mounts'], routes: ModuleRoute[]) {
  setLoadedModule({ id, version: '1.0.0', json: json(id, mounts), dir: `/x/${id}`, definition: { manifest: {}, tools: () => [], routes } })
}

afterEach(() => clearLoadedModules())

describe('matchPattern', () => {
  it('matches static, [param] and [...rest] segments', () => {
    expect(matchPattern('/m/a', '/m/a')?.params).toEqual({})
    expect(matchPattern('/m/a/[id]', '/m/a/42')?.params).toEqual({ id: '42' })
    expect(matchPattern('/m/a/[...rest]', '/m/a/x/y')?.params).toEqual({ rest: 'x/y' })
    expect(matchPattern('/m/a/[...rest]', '/m/a')?.params).toEqual({ rest: '' })
    expect(matchPattern('/m/a/[id]', '/m/a')).toBeNull()
    expect(matchPattern('/m/a', '/m/a/b')).toBeNull()
  })
})

describe('resolveRoute', () => {
  it('picks the module by mount and the most specific route', () => {
    load('people', [{ prefix: '/m/email/people', kind: 'page' }, { prefix: '/api/contacts', kind: 'api' }], [page('/m/email/people'), page('/m/email/people/[id]'), page('/m/email/people/new'), api('/api/contacts/[...rest]')])
    expect(resolveRoute('/m/email/people/new', 'page')?.route.pattern).toBe('/m/email/people/new')
    expect(resolveRoute('/m/email/people/7', 'page')?.params).toEqual({ id: '7' })
    expect(resolveRoute('/m/email/people/', 'page')?.route.pattern).toBe('/m/email/people')
    expect(resolveRoute('/api/contacts/next-up', 'api')?.params).toEqual({ rest: 'next-up' })
    expect(resolveRoute('/api/contacts/next-up', 'page')).toBeNull()
    expect(resolveRoute('/m/email/inbox', 'page')).toBeNull()
  })
  it('refuses two modules mounting the same prefix of one kind', () => {
    load('a', [{ prefix: '/m/a', kind: 'page' }], [page('/m/a')])
    expect(() => load('b', [{ prefix: '/m/a', kind: 'page' }], [])).toThrow(/also mounted by module a/)
    expect(() => load('c', [{ prefix: '/m/a', kind: 'api' }], [])).not.toThrow()
  })
  it('lets a module mount inside another module’s prefix: the longest prefix owns the URL (Drive and /drive/github)', () => {
    load('drive', [{ prefix: '/drive', kind: 'page' }], [page('/drive'), page('/drive/[...rest]')])
    load('repos', [{ prefix: '/drive/github', kind: 'page' }], [page('/drive/github')])
    expect(resolveRoute('/drive/github', 'page')?.module.id).toBe('repos')
    expect(resolveRoute('/drive/file/1', 'page')?.module.id).toBe('drive')
    expect(resolveRoute('/drive', 'page')?.module.id).toBe('drive')
    // The other order loads too.
    clearLoadedModules()
    load('repos', [{ prefix: '/drive/github', kind: 'page' }], [page('/drive/github')])
    expect(() => load('drive', [{ prefix: '/drive', kind: 'page' }], [page('/drive')])).not.toThrow()
  })
  it('a reload of the same module replaces its routes', () => {
    load('a', [{ prefix: '/m/a', kind: 'page' }], [page('/m/a')])
    load('a', [{ prefix: '/m/a', kind: 'page' }], [page('/m/a/[id]')])
    expect(resolveRoute('/m/a', 'page')).toBeNull()
    expect(resolveRoute('/m/a/1', 'page')?.route.pattern).toBe('/m/a/[id]')
  })
})

describe('readiness', () => {
  it('waits until boot marks the official modules ready', async () => {
    vi.resetModules()
    const t = await import('./mount-table')
    let done = false
    const waiting = t.officialModulesReady().then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    t.markOfficialModulesReady()
    await waiting
    expect(done).toBe(true)
  })
  it('a re-composed boot loads again: waiting starts over until that load is marked; a first load still pending is kept', async () => {
    vi.resetModules()
    const t = await import('./mount-table')
    const first = t.officialModulesReady()
    t.officialModulesLoading()
    expect(t.officialModulesReady()).toBe(first)
    t.markOfficialModulesReady()
    await first

    t.officialModulesLoading()
    let done = false
    const again = t.officialModulesReady().then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    t.markOfficialModulesReady()
    await again
    expect(done).toBe(true)

    // After a failed boot too: the retry's load is waited for.
    t.officialModulesLoading()
    t.failOfficialModules(new Error('boot failed'))
    await expect(t.officialModulesReady()).rejects.toThrow('boot failed')
    t.officialModulesLoading()
    const retry = t.officialModulesReady()
    t.markOfficialModulesReady()
    await expect(retry).resolves.toBeUndefined()
  })
  it('fails waiting requests when the app boot failed', async () => {
    vi.resetModules()
    const t = await import('./mount-table')
    t.failOfficialModules(new Error('boot failed'))
    await expect(t.officialModulesReady()).rejects.toThrow('boot failed')
  })
})
