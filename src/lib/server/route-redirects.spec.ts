import { describe, expect, it } from 'vitest'
import { isRedirect } from '@sveltejs/kit'
import { handleRouteRedirects, routeRedirectFor } from './route-redirects'

/**
 * Pure redirects (incident 2026-12-04, round 6 X3b): a URL whose only job is to send the visitor
 * elsewhere is answered in `handle`, before any load runs. A redirecting leaf load used to return
 * while the (nucleus) layout loads were still running; the request DB closed under them and the
 * journal filled with "getDb() was called outside an active request" 500s.
 */
const at = (path: string) => routeRedirectFor(new URL(`https://os.test${path}`))

describe('routeRedirectFor: every old URL keeps its target, status and query', () => {
  it.each([
    ['/m/memory', 307, '/m/memory/projects'],
    ['/m/memory?x=1', 307, '/m/memory/projects'],
    ['/m/memory/tasks', 308, '/m/memory/projects#todos'],
    ['/m/memory/tasks?event=e1&segment=overdue', 308, '/m/memory/projects?event=e1&segment=overdue#todos'],
    ['/settings/coworkers', 308, '/coworkers'],
    ['/settings/coworkers/x?a=1', 308, '/coworkers/x?a=1'],
    ['/settings/coworkers/a/b', 308, '/coworkers/a/b'],
    ['/m/repos', 308, '/drive/github'],
    ['/m/repos/r1?t=2', 308, '/drive/github/r1?t=2'],
    ['/m/contacts', 308, '/m/email/people'],
    ['/m/contacts/new', 308, '/m/email/people/new'],
    ['/m/email/domains', 308, '/m/email/setup#domains'],
    ['/m/email/domains?x=1', 308, '/m/email/setup#domains'],
    ['/m/email/company', 308, '/m/email/transactional'],
    ['/m/email/company/abc?q=1', 308, '/m/email/transactional/abc?q=1'],
    ['/m/email/contacts', 308, '/m/email/marketing/lists'],
    ['/m/email/contacts/abc?tab=pending', 308, '/m/email/marketing/lists/abc?tab=pending'],
    ['/m/email/flows', 308, '/m/email/marketing/flows'],
    ['/m/email/flows/f1', 308, '/m/email/marketing/flows/f1'],
    ['/m/email/marketing', 307, '/m/email/marketing/emails'],
    ['/m/email/marketing?x=1', 307, '/m/email/marketing/emails?x=1'],
  ] as const)('%s → %i %s', (path, status, location) => {
    expect(at(path)).toEqual({ status, location })
  })

  it.each([
    '/m/memory/projects',
    '/m/memory/tasks/x',
    '/m/email/domains/d1',
    '/m/email/marketing/lists',
    '/m/email/marketing/emails',
    '/m/email',
    '/m/email/companyx',
    '/settings/coworkersx',
    '/m/repository',
  ])('leaves %s alone', (path) => {
    expect(at(path)).toBeNull()
  })
})

describe('handleRouteRedirects', () => {
  const event = (path: string, method = 'GET') =>
    ({
      url: new URL(`https://os.test${path}`),
      request: new Request(`https://os.test${path}`, { method }),
    }) as never
  const resolve = () => new Response('page')

  it('throws the redirect before resolve (SvelteKit answers page and __data.json requests with it)', async () => {
    let resolved = false
    try {
      await handleRouteRedirects({
        event: event('/m/email/marketing?x=1'),
        resolve: () => ((resolved = true), resolve()),
      } as never)
      throw new Error('no redirect')
    } catch (e) {
      expect(isRedirect(e)).toBe(true)
      expect(e).toMatchObject({ status: 307, location: '/m/email/marketing/emails?x=1' })
    }
    expect(resolved).toBe(false)
  })

  it('redirects HEAD like GET', async () => {
    expect(() =>
      handleRouteRedirects({ event: event('/m/memory', 'HEAD'), resolve } as never),
    ).toThrow(expect.objectContaining({ status: 307, location: '/m/memory/projects' }))
  })

  it('passes other methods and other paths through to the route', async () => {
    expect(
      await (
        await handleRouteRedirects({ event: event('/m/memory', 'POST'), resolve } as never)
      ).text(),
    ).toBe('page')
    expect(
      await (
        await handleRouteRedirects({ event: event('/m/memory/projects'), resolve } as never)
      ).text(),
    ).toBe('page')
  })
})
