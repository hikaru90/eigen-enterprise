import { describe, expect, it, vi } from 'vitest'
import { resolveClientSettings, type OAuthProviderId } from '$lib/server/oauth/providers'
import { relaySeal } from '$lib/server/oauth/seal'
import { memoryConnectHubStore } from '../../../modules/connect-hub/memory-store'
import {
  callback,
  ConnectHubError,
  HANDOFF_TTL_MS,
  offer,
  redeem,
  refresh,
  start,
  STATE_TTL_MS,
  status,
  sweep,
  type ConnectHubDeps,
  type RelayLog,
} from '../../../modules/connect-hub/service'
import { hostOAuthRelay } from './hub-services'

/**
 * The sign-in relay end to end on this side of the SDK: connect-hub's relay logic (an official module
 * on the SDK) with the host's real OAuth protocol (hostOAuthRelay: Google / Microsoft endpoints, PKCE,
 * token answers) and the real relay seal; the providers answer through a fake fetch. Here in the core
 * because it composes the host's protocol, which a module's own specs cannot import.
 */

/** Stands in for the hub's signature error (the core injects the real check; connect-hub never imports Contribute). */
class SignatureRefused extends Error {
  readonly code = 'unauthorized'
}

const INSTALL = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const T0 = Date.parse('2026-12-10T10:00:00Z')
const ORIGIN = 'https://os.makers.example'
const RETURN = 'https://os.acme.example/api/oauth/google/relay?s=inst-state'
const SECRET_REFRESH = 'rt-secret-1'
const SECRET_ACCESS = 'at-secret-1'

const env = {
  GOOGLE_OAUTH_CLIENT_ID: 'makers-google-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'makers-google-secret',
  MICROSOFT_OAUTH_CLIENT_ID: 'makers-ms-id',
  MICROSOFT_OAUTH_CLIENT_SECRET: 'makers-ms-secret',
  MICROSOFT_OAUTH_TENANT: 'common',
}

const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`

function tokenFetch(answers: Array<{ status: number; body: Record<string, unknown> }>) {
  const calls: Array<{ url: string; body: URLSearchParams }> = []
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.startsWith('https://graph.microsoft.com/')) return new Response(JSON.stringify({ mail: 'ana@contoso.example' }), { status: 200 })
    calls.push({ url: u, body: new URLSearchParams(String(init?.body)) })
    const a = answers.shift()
    if (!a) throw new Error('unexpected token call')
    return new Response(JSON.stringify(a.body), { status: a.status })
  })
  return { f: f as unknown as typeof fetch, calls }
}

function fixture(opts: { configured?: OAuthProviderId[]; fetch?: typeof fetch; authenticate?: ConnectHubDeps['authenticate'] } = {}) {
  const store = memoryConnectHubStore()
  const clock = { now: T0 }
  const logs: RelayLog[] = []
  let n = 0
  const configured = opts.configured ?? ['google', 'microsoft']
  const deps: ConnectHubDeps = {
    store,
    authenticate: opts.authenticate ?? (async () => ({ installId: INSTALL })),
    seal: () => relaySeal('test-master-key'),
    settings: async (p) => resolveClientSettings(p, configured.includes(p) ? env : {}, null),
    oauth: hostOAuthRelay,
    origin: () => ORIGIN,
    fetch: opts.fetch ?? (vi.fn() as unknown as typeof fetch),
    now: () => clock.now,
    newId: () => `id-${++n}`,
    log: (e) => logs.push(e),
  }
  return { store, clock, logs, deps }
}

const req = (body: unknown, method = 'POST', path = '/api/hub/connect/start') => ({ method, path, headers: new Headers(), body: typeof body === 'string' ? body : JSON.stringify(body) })
const startBody = (over: Record<string, unknown> = {}) => ({ provider: 'google', scopes: ['https://www.googleapis.com/auth/calendar.events'], returnTo: RETURN, ...over })

async function rejects(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(ConnectHubError)
  expect((err as ConnectHubError).code).toBe(code)
}

describe('start', () => {
  it('keeps a state row (sealed verifier, ten minutes) and answers the provider URL with the relay callback', async () => {
    const { deps, store } = fixture()
    const out = await start(deps, req(startBody()))
    expect(out.status).toBe(200)
    const url = new URL(String(out.body.authorizationUrl))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe('makers-google-id')
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/hub/connect/google/callback`)
    expect(url.searchParams.get('state')).toBe('id-1')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/calendar.events')
    expect(out.body.expiresAt).toBe(new Date(T0 + STATE_TTL_MS).toISOString())
    const row = store.states.get('id-1')!
    expect(row).toMatchObject({ installId: INSTALL, provider: 'google', returnTo: RETURN })
    // The verifier is sealed, bound to its row and install.
    const verifier = relaySeal('test-master-key').open(row.verifierSealed, 'state_verifier', 'id-1', INSTALL)
    expect(verifier.length).toBeGreaterThan(20)
    expect(row.verifierSealed).not.toContain(verifier)
    expect(() => relaySeal('test-master-key').open(row.verifierSealed, 'state_verifier', 'id-1', OTHER)).toThrow()
  })

  it('refuses a scope outside the allowlist with scope_not_offered, storing nothing', async () => {
    const { deps, store } = fixture()
    await rejects(start(deps, req(startBody({ scopes: ['https://www.googleapis.com/auth/gmail.readonly'] }))), 'scope_not_offered')
    await rejects(start(deps, req(startBody({ provider: 'microsoft', scopes: ['Mail.Read'], returnTo: 'https://os.acme.example/api/oauth/microsoft/relay' }))), 'scope_not_offered')
    expect(store.states.size).toBe(0)
  })

  it.each([
    'http://os.acme.example/api/oauth/google/relay',
    'https://os.acme.example/api/oauth/google/callback',
    'https://os.acme.example/api/oauth/microsoft/relay',
  ])('refuses returnTo %s', async (returnTo) => {
    const { deps, store } = fixture()
    await rejects(start(deps, req(startBody({ returnTo }))), 'invalid')
    expect(store.states.size).toBe(0)
  })

  it('refuses an extra key, an unknown provider and empty scopes', async () => {
    const { deps } = fixture()
    await rejects(start(deps, req({ ...startBody(), extra: 1 })), 'invalid')
    await rejects(start(deps, req(startBody({ provider: 'github' }))), 'invalid')
    await rejects(start(deps, req(startBody({ scopes: [] }))), 'invalid')
    await rejects(start(deps, req('not json')), 'invalid')
  })

  it('answers not_offered while the makers’ app for the provider is not set up', async () => {
    const { deps } = fixture({ configured: ['microsoft'] })
    await rejects(start(deps, req(startBody())), 'not_offered')
  })

  it('reads nothing when the signature does not hold, and counts a failure', async () => {
    const { deps, store, logs } = fixture({
      authenticate: async () => {
        throw new SignatureRefused('request not accepted: bad signature')
      },
    })
    await expect(start(deps, req(startBody()))).rejects.toBeInstanceOf(SignatureRefused)
    expect(store.states.size).toBe(0)
    expect((await store.counts('2026-12-10')).failure).toBe(1)
    expect(logs).toEqual([{ installId: null, provider: null, route: 'start', outcome: 'unauthorized' }])
  })
})

async function startedGoogle(f: ReturnType<typeof fixture>) {
  await start(f.deps, req(startBody()))
  return 'id-1'
}

describe('callback', () => {
  it('exchanges the code with the secret + verifier, seals a two-minute handoff, deletes the state and redirects with handoff=<id>', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: SECRET_ACCESS, refresh_token: SECRET_REFRESH, expires_in: 3600, id_token: idToken('ana@acme.example') } }])
    const f = fixture({ fetch: tf.f })
    const state = await startedGoogle(f)
    const out = await callback(f.deps, 'google', new URL(`${ORIGIN}/api/hub/connect/google/callback?code=c0de&state=${state}`))
    expect(out.kind).toBe('redirect')
    const back = new URL(out.kind === 'redirect' ? out.location : '')
    expect(back.origin + back.pathname).toBe('https://os.acme.example/api/oauth/google/relay')
    expect(back.searchParams.get('s')).toBe('inst-state')
    expect(back.searchParams.get('handoff')).toBe('id-2')
    expect(f.store.states.size).toBe(0)
    const h = f.store.handoffs.get('id-2')!
    expect(h.installId).toBe(INSTALL)
    expect(h.expiresAt.getTime()).toBe(T0 + HANDOFF_TTL_MS)
    expect(h.payloadSealed).not.toContain(SECRET_REFRESH)
    expect(h.payloadSealed).not.toContain(SECRET_ACCESS)
    const sent = tf.calls[0]!.body
    expect(sent.get('client_secret')).toBe('makers-google-secret')
    expect(sent.get('code')).toBe('c0de')
    expect(sent.get('redirect_uri')).toBe(`${ORIGIN}/api/hub/connect/google/callback`)
    expect(sent.get('code_verifier')?.length).toBeGreaterThan(20)
    // Logs carry no token or code.
    expect(JSON.stringify(f.logs)).not.toMatch(/c0de|rt-secret|at-secret/)
  })

  it('an unknown state, a state of another provider or an expired one → error page, nothing stored', async () => {
    const f = fixture()
    expect(await callback(f.deps, 'google', new URL(`${ORIGIN}/x?code=c&state=nope`))).toMatchObject({ kind: 'error', status: 400 })
    await startedGoogle(f)
    expect(await callback(f.deps, 'microsoft', new URL(`${ORIGIN}/x?code=c&state=id-1`))).toMatchObject({ kind: 'error', status: 400 })
    await start(f.deps, req(startBody()))
    f.clock.now += STATE_TTL_MS + 1
    expect(await callback(f.deps, 'google', new URL(`${ORIGIN}/x?code=c&state=id-2`))).toMatchObject({ kind: 'error', status: 400 })
    expect(f.store.handoffs.size).toBe(0)
    expect((await f.store.counts('2026-12-10')).failure).toBe(3)
  })

  it('a provider error → error page naming it, state gone, nothing stored', async () => {
    const f = fixture()
    await startedGoogle(f)
    const out = await callback(f.deps, 'google', new URL(`${ORIGIN}/x?error=access_denied&state=id-1`))
    expect(out).toMatchObject({ kind: 'error', status: 400 })
    expect(out.kind === 'error' && out.message).toContain('access_denied')
    expect(f.store.states.size).toBe(0)
    expect(f.store.handoffs.size).toBe(0)
  })

  it('a refused code exchange → 502 page, nothing stored', async () => {
    const tf = tokenFetch([{ status: 400, body: { error: 'invalid_grant' } }])
    const f = fixture({ fetch: tf.f })
    await startedGoogle(f)
    expect(await callback(f.deps, 'google', new URL(`${ORIGIN}/x?code=c&state=id-1`))).toMatchObject({ kind: 'error', status: 502 })
    expect(f.store.handoffs.size).toBe(0)
  })
})

describe('redeem', () => {
  async function handedOff() {
    const tf = tokenFetch([{ status: 200, body: { access_token: SECRET_ACCESS, refresh_token: SECRET_REFRESH, expires_in: 3600, id_token: idToken('ana@acme.example') } }])
    const f = fixture({ fetch: tf.f })
    await startedGoogle(f)
    await callback(f.deps, 'google', new URL(`${ORIGIN}/x?code=c&state=id-1`))
    return f
  }

  it('answers the token set once, to the install that started it', async () => {
    const f = await handedOff()
    const out = await redeem(f.deps, req({ handoff: 'id-2' }, 'POST', '/api/hub/connect/redeem'))
    expect(out).toEqual({
      status: 200,
      body: {
        provider: 'google',
        accessToken: SECRET_ACCESS,
        refreshToken: SECRET_REFRESH,
        expiresAt: new Date(T0 + 3600_000).toISOString(),
        scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'],
        account: 'ana@acme.example',
      },
    })
    await rejects(redeem(f.deps, req({ handoff: 'id-2' })), 'not_found')
    expect((await f.store.counts('2026-12-10')).redeem).toBe(1)
  })

  it('another install cannot redeem it (and does not burn it)', async () => {
    const f = await handedOff()
    const other = { ...f.deps, authenticate: async () => ({ installId: OTHER }) }
    await rejects(redeem(other, req({ handoff: 'id-2' })), 'not_found')
    expect(f.store.handoffs.has('id-2')).toBe(true)
  })

  it('an expired handoff is gone after two minutes', async () => {
    const f = await handedOff()
    f.clock.now += HANDOFF_TTL_MS
    await rejects(redeem(f.deps, req({ handoff: 'id-2' })), 'not_found')
  })
})

describe('refresh (pass-through, stateless)', () => {
  it('answers a fresh access token; Microsoft’s rotated refresh token is returned', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: 'at-2', refresh_token: 'rt-rotated', expires_in: 3600 } }])
    const f = fixture({ fetch: tf.f })
    const out = await refresh(f.deps, req({ provider: 'microsoft', refreshToken: 'rt-1' }))
    expect(out).toEqual({ status: 200, body: { accessToken: 'at-2', expiresAt: new Date(T0 + 3600_000).toISOString(), refreshToken: 'rt-rotated' } })
    expect(tf.calls[0]!.url).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/token')
    expect(tf.calls[0]!.body.get('client_secret')).toBe('makers-ms-secret')
    expect(tf.calls[0]!.body.has('scope')).toBe(false)
    expect(f.store.states.size + f.store.handoffs.size).toBe(0)
  })

  it('no rotated token → no refreshToken key', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: 'at-2', expires_in: 3600 } }])
    const out = await refresh(fixture({ fetch: tf.f }).deps, req({ provider: 'google', refreshToken: 'rt-1' }))
    expect(out.body).not.toHaveProperty('refreshToken')
  })

  it('invalid_grant → grant_revoked (409); another refusal → upstream', async () => {
    const tf = tokenFetch([
      { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } },
      { status: 400, body: { error: 'invalid_client' } },
    ])
    const f = fixture({ fetch: tf.f })
    await rejects(refresh(f.deps, req({ provider: 'google', refreshToken: 'rt-1' })), 'grant_revoked')
    await rejects(refresh(f.deps, req({ provider: 'google', refreshToken: 'rt-1' })), 'upstream')
    expect(JSON.stringify(f.logs)).not.toContain('rt-1')
  })

  it('optional scopes must be on the allowlist and are sent', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: 'at-2', expires_in: 3600 } }])
    const f = fixture({ fetch: tf.f })
    await rejects(refresh(f.deps, req({ provider: 'microsoft', refreshToken: 'r', scopes: ['Mail.Read'] })), 'scope_not_offered')
    await refresh(f.deps, req({ provider: 'microsoft', refreshToken: 'r', scopes: ['offline_access', 'Calendars.ReadWrite'] }))
    expect(tf.calls[0]!.body.get('scope')).toBe('offline_access Calendars.ReadWrite')
  })
})

describe('offer, sweep, status', () => {
  it('offers configured providers with their allowlist', async () => {
    const out = await offer(fixture({ configured: ['google'] }).deps, req('', 'GET', '/api/hub/connect/offer'))
    expect(out.body).toEqual({
      providers: [{ provider: 'google', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/webmasters.readonly'] }],
    })
  })

  it('the sweep deletes expired states and handoffs only', async () => {
    const f = fixture()
    await start(f.deps, req(startBody()))
    await f.store.insertHandoff({ id: 'h', installId: INSTALL, provider: 'google', payloadSealed: 'x', expiresAt: new Date(T0 + HANDOFF_TTL_MS) })
    expect(await sweep(f.deps)).toEqual({ states: 0, handoffs: 0 })
    f.clock.now += HANDOFF_TTL_MS
    expect(await sweep(f.deps)).toEqual({ states: 0, handoffs: 1 })
    f.clock.now += STATE_TTL_MS
    expect(await sweep(f.deps)).toEqual({ states: 1, handoffs: 0 })
  })

  it('status: providers, redirect URIs to register, today’s counts — no tokens', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: 'at', expires_in: 60 } }])
    const f = fixture({ configured: ['google'], fetch: tf.f })
    await start(f.deps, req(startBody()))
    await refresh(f.deps, req({ provider: 'google', refreshToken: 'r' }))
    await rejects(redeem(f.deps, req({ handoff: 'nope' })), 'not_found')
    expect(await status(f.deps, true)).toEqual({
      active: true,
      origin: ORIGIN,
      providers: [
        { provider: 'google', configured: true, scopes: expect.any(Array), redirectUris: [`${ORIGIN}/api/hub/connect/google/callback`] },
        { provider: 'microsoft', configured: false, scopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite'], redirectUris: [`${ORIGIN}/api/hub/connect/microsoft/callback`] },
      ],
      today: { starts: 1, redeems: 0, refreshes: 1, failures: 1 },
    })
  })
})
