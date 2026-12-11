import { describe, expect, it, vi } from 'vitest'
import type { OAuthRelay } from '../../../../../../contracts/sdk/official'
import { InstallRefused, type ConnectHubRuntime } from '../../../../http'
import { memoryConnectHubStore } from '../../../../memory-store'
import type { ConnectHubDeps } from '../../../../service'
import { _deps as cb, GET as callbackGET } from './[provider]/callback/+server'
import { _deps as off, GET as offerGET } from './offer/+server'
import { _deps as rd, POST as redeemPOST } from './redeem/+server'
import { _deps as rf, POST as refreshPOST } from './refresh/+server'
import { _deps as st, POST as startPOST } from './start/+server'

const INSTALL = '11111111-1111-4111-8111-111111111111'

/** The host's OAuth protocol as far as these routes reach it: names only (no provider is configured here). */
const oauth = {
  label: (p: string) => (p === 'google' ? 'Google' : 'Microsoft'),
  identityScopes: () => [],
  oauthError: () => null,
} as unknown as OAuthRelay

function runtime(active = true, over: Partial<ConnectHubDeps> = {}): ConnectHubRuntime & { deps: () => Promise<ConnectHubDeps> } {
  const deps: ConnectHubDeps = {
    store: memoryConnectHubStore(),
    authenticate: async () => ({ installId: INSTALL }),
    seal: () => {
      throw new Error('no seal in this spec')
    },
    settings: async () => ({ configured: false }),
    oauth,
    origin: () => 'https://os.makers.example',
    fetch: vi.fn() as unknown as typeof fetch,
    now: () => Date.now(),
    log: () => {},
    ...over,
  }
  return { active: async () => active, deps: async () => deps }
}

const post = (handler: typeof startPOST, path: string, body: string) =>
  handler({ request: new Request(`https://hub.test${path}`, { method: 'POST', body }), url: new URL(`https://hub.test${path}`), params: {} } as never)

describe('/api/hub/connect/* (plan/phase-connect-relay.md §3)', () => {
  it('every route answers 404 while connect-hub is off', async () => {
    for (const d of [st, rd, rf, off, cb]) d.runtime = runtime(false)
    expect((await post(startPOST, '/api/hub/connect/start', '{}')).status).toBe(404)
    expect((await post(redeemPOST, '/api/hub/connect/redeem', '{}')).status).toBe(404)
    expect((await post(refreshPOST, '/api/hub/connect/refresh', '{}')).status).toBe(404)
    const u = new URL('https://hub.test/api/hub/connect/offer')
    expect((await offerGET({ request: new Request(u), url: u, params: {} } as never)).status).toBe(404)
    const c = new URL('https://hub.test/api/hub/connect/google/callback?code=c&state=s')
    expect((await callbackGET({ request: new Request(c), url: c, params: { provider: 'google' } } as never)).status).toBe(404)
  })

  it('a bad signature is 401; a scope off the allowlist is 400 scope_not_offered', async () => {
    st.runtime = runtime(true, {
      authenticate: async () => {
        throw new InstallRefused(401, 'unauthorized', 'request not accepted: bad signature')
      },
    })
    expect((await post(startPOST, '/api/hub/connect/start', '{}')).status).toBe(401)
    st.runtime = runtime(true)
    const res = await post(
      startPOST,
      '/api/hub/connect/start',
      JSON.stringify({ provider: 'google', scopes: ['https://mail.google.com/'], returnTo: 'https://os.acme.example/api/oauth/google/relay' }),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'scope_not_offered' })
  })

  it('redeem of an unknown handoff is 404 not_found', async () => {
    rd.runtime = runtime(true)
    const res = await post(redeemPOST, '/api/hub/connect/redeem', JSON.stringify({ handoff: 'nope' }))
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'not_found' })
  })

  it('the callback with an unknown state is a plain HTML error page, no redirect', async () => {
    cb.runtime = runtime(true)
    const c = new URL('https://hub.test/api/hub/connect/google/callback?code=c&state=unknown')
    const res = await callbackGET({ request: new Request(c), url: c, params: { provider: 'google' } } as never)
    expect(res.status).toBe(400)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('no longer valid')
  })
})
