import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OfficialModuleJson } from '../../../contracts/official-module'
import { definePublicSurface, sseResponse, type PublicSurface } from '../../../contracts/sdk/official/public'
import { clearLoadedModules, setLoadedModule } from './mount-table'
import { checkOrigins, checkPublicSurface, handlePublic, mergeFrameAncestors, resetPublicRateLimits } from './public'

const SITE = 'https://shop.example'
const json = (statics: string[] = ['widget.js']): OfficialModuleJson => ({
  format: 'eigen.official-module/1',
  id: 'support',
  version: '1.0.0',
  coreApi: '^1.1.0',
  usesHostSurface: false,
  commit: 'b'.repeat(40),
  mounts: [],
  css: [],
  migrations: [],
  public: { static: statics },
})

let seen: unknown[] = []
const switchedOff = new Set<string>()
const surface = (over: Partial<PublicSurface> = {}): PublicSurface =>
  definePublicSurface({
    routes: [
      {
        pattern: '/chat',
        kind: 'page',
        handlers: { GET: () => new Response('<p>chat</p>', { headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY' } }) },
      },
      {
        pattern: '/api/[conversation]/messages',
        kind: 'endpoint',
        handlers: {
          POST: (e) => {
            seen.push(e)
            return Response.json({ ok: true, conversation: e.params.conversation })
          },
        },
      },
      {
        pattern: '/api/events',
        kind: 'endpoint',
        handlers: {
          GET: (e) =>
            sseResponse(e.request.signal, (send, close) => {
              send({ event: 'hello', data: 'a\nb' })
              close()
            }),
        },
      },
    ],
    allowedOrigins: ({ url }) => (url.searchParams.get('site') === 's1' ? [SITE] : []),
    rateLimit: { perIp: { limit: 3, windowSeconds: 60 }, perVisitor: { limit: 2, windowSeconds: 60 } },
    visitorToken: (request) => request.headers.get('x-ee-visitor'),
    static: { 'widget.js': { file: 'widget.js', contentType: 'text/javascript; charset=utf-8' } },
    ...over,
  })

let dir = ''
const mount = (s: PublicSurface = surface()) =>
  setLoadedModule({ id: 'support', version: '1.0.0', json: json(), dir, definition: { manifest: {}, tools: () => [], routes: [] }, publicSurface: s })

const call = (path: string, init: RequestInit & { ip?: string } = {}) => {
  const url = new URL(`https://os.example${path}`)
  return handlePublic({ request: new Request(url, init), url, clientIp: init.ip ?? '10.0.0.1', isActive: async (id) => !switchedOff.has(id) })
}

beforeEach(() => {
  clearLoadedModules()
  resetPublicRateLimits()
  seen = []
  switchedOff.clear()
  dir = mkdtempSync(join(tmpdir(), 'pub-'))
  mkdirSync(join(dir, 'client'))
  writeFileSync(join(dir, 'client', 'widget.js'), 'console.log(1)')
  mount()
})
afterEach(() => clearLoadedModules())

describe('public surface: routing', () => {
  it('404s a module without a public surface or an unknown route', async () => {
    expect((await call('/pub/nobody/chat?site=s1')).status).toBe(404)
    expect((await call('/pub/support/nope?site=s1')).status).toBe(404)
  })
  it('404s every route and file of a switched-off module, without calling it', async () => {
    switchedOff.add('support')
    expect((await call('/pub/support/chat?site=s1')).status).toBe(404)
    expect((await call('/pub/support/static/widget.js')).status).toBe(404)
    expect(seen).toEqual([])
  })
})

describe('public surface: origins', () => {
  it('refuses when the module allows no origin (never "allow all")', async () => {
    expect((await call('/pub/support/chat')).status).toBe(403)
  })
  it('a page gets frame-ancestors of exactly the allowed origins, X-Frame-Options dropped', async () => {
    const res = await call('/pub/support/chat?site=s1')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toBe(`frame-ancestors 'self' ${SITE}`)
    expect(res.headers.get('x-frame-options')).toBeNull()
  })
  it('an endpoint refuses another origin and echoes an allowed one', async () => {
    const other = await call('/pub/support/api/c1/messages?site=s1', { method: 'POST', headers: { origin: 'https://evil.example' } })
    expect(other.status).toBe(403)
    expect(seen).toEqual([])
    const ok = await call('/pub/support/api/c1/messages?site=s1', { method: 'POST', headers: { origin: SITE } })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(await ok.json()).toEqual({ ok: true, conversation: 'c1' })
  })
  it('answers preflight with the route methods for an allowed origin', async () => {
    const res = await call('/pub/support/api/c1/messages?site=s1', { method: 'OPTIONS', headers: { origin: SITE } })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(res.headers.get('access-control-allow-methods')).toBe('POST')
  })
  it('fails loud on a malformed origin from the module', () => {
    expect(() => checkOrigins('support', ['*'])).toThrow(/scheme:\/\/host/)
    expect(() => checkOrigins('support', ['https://a.example/path'])).toThrow()
  })
})

describe('public surface: visitor principal', () => {
  it('hands the handler a visitor with no rights and no locals', async () => {
    await call('/pub/support/api/c1/messages?site=s1', { method: 'POST', headers: { origin: SITE, 'x-ee-visitor': 'v1' } })
    const e = seen[0] as Record<string, unknown>
    expect(e.visitor).toEqual({ kind: 'visitor', moduleId: 'support', visitorToken: 'v1', origin: SITE, roles: [] })
    expect(e).not.toHaveProperty('locals')
    expect(e).not.toHaveProperty('cookies')
  })
})

describe('public surface: rate limits', () => {
  it('429s past the per-visitor limit with Retry-After', async () => {
    const post = () => call('/pub/support/api/c1/messages?site=s1', { method: 'POST', headers: { origin: SITE, 'x-ee-visitor': 'v1' } })
    expect((await post()).status).toBe(200)
    expect((await post()).status).toBe(200)
    const res = await post()
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })
  it('429s past the per-IP limit, whatever the visitor token', async () => {
    for (let i = 0; i < 3; i++) expect((await call('/pub/support/chat?site=s1')).status).toBe(200)
    expect((await call('/pub/support/chat?site=s1')).status).toBe(429)
    expect((await call('/pub/support/chat?site=s1', { ip: '10.0.0.2' })).status).toBe(200)
  })
  it('fails loud without a client address', async () => {
    const url = new URL('https://os.example/pub/support/chat?site=s1')
    await expect(handlePublic({ request: new Request(url), url, clientIp: null, isActive: async () => true })).rejects.toThrow(/client address/)
  })
})

describe('public surface: server-sent events', () => {
  it('streams text/event-stream with no-transform', async () => {
    const res = await call('/pub/support/api/events?site=s1', { headers: { origin: SITE } })
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(res.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(await res.text()).toBe(': open\n\nevent: hello\ndata: a\ndata: b\n\n')
  })
})

describe('public surface: static files', () => {
  it('serves the widget loader with its type, a short cache and CORS *', async () => {
    const res = await call('/pub/support/static/widget.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, must-revalidate')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(await res.text()).toBe('console.log(1)')
  })
  it('404s an undeclared file', async () => {
    expect((await call('/pub/support/static/other.js')).status).toBe(404)
  })
})

describe('checkPublicSurface (loader)', () => {
  it('requires module.json public and the server entry to agree', () => {
    expect(() => checkPublicSurface({ ...json(), public: undefined }, surface())).toThrow(/does not declare public/)
    expect(() => checkPublicSurface(json(), undefined)).toThrow(/no publicSurface/)
    expect(() => checkPublicSurface(json([]), surface())).toThrow(/they must be equal/)
    expect(checkPublicSurface(json(), surface())).toBeDefined()
  })
  it('reserves /static and requires both rate limits', () => {
    expect(() =>
      checkPublicSurface(json(), surface({ routes: [{ pattern: '/static/x', kind: 'endpoint', handlers: {} }] })),
    ).toThrow(/reserved/)
    expect(() =>
      checkPublicSurface(json(), surface({ rateLimit: { perIp: { limit: 1, windowSeconds: 1 } } as PublicSurface['rateLimit'] })),
    ).toThrow(/perVisitor/)
  })
})

describe('public surface: page CSP merge', () => {
  it('keeps the page\'s own CSP and replaces its frame-ancestors with the host\'s', async () => {
    const page = (csp: string) =>
      surface({
        routes: [{ pattern: '/chat', kind: 'page', handlers: { GET: () => new Response('<p>chat</p>', { headers: { 'content-security-policy': csp } }) } }],
      })
    mount(page("default-src 'self'; frame-ancestors *; script-src 'self' 'nonce-abc'"))
    const res = await call('/pub/support/chat?site=s1')
    expect(res.headers.get('content-security-policy')).toBe(
      `default-src 'self'; script-src 'self' 'nonce-abc'; frame-ancestors 'self' ${SITE}`,
    )
  })
  it('merges case-insensitively, drops empty directives, host-only without a module CSP', () => {
    expect(mergeFrameAncestors("img-src data:; FRAME-ANCESTORS 'none';", ['https://a.example'])).toBe(
      "img-src data:; frame-ancestors 'self' https://a.example",
    )
    expect(mergeFrameAncestors(null, ['https://a.example'])).toBe("frame-ancestors 'self' https://a.example")
  })
})
