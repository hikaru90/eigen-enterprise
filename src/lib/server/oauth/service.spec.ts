import { describe, expect, it } from 'vitest'
import { OAuthError } from './errors'
import { pkceChallenge } from './protocol'
import { resolveClientSettings, type ClientValues } from './providers'
import { RELAY_NOT_CONFIGURED, type RelayClient } from './relay'
import { grantSeal } from './seal'
import { createHostOAuth, type HostOAuthDeps } from './service'
import { memoryOAuthStore } from './store'

/** Mocked HTTP: each call is matched by a handler; unmatched calls fail the test loudly. */
type Call = { method: string; url: URL; body: string }
type Handler = (c: Call) => Response | null

function fakeFetch(handlers: Handler[]) {
  const calls: Call[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const c: Call = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : '' }
    calls.push(c)
    for (const h of handlers) {
      const r = h(c)
      if (r) return r
    }
    throw new Error(`unexpected fetch ${c.method} ${url.href}`)
  }) as typeof fetch
  return { f, calls }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const idToken = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`

const ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'gid',
  GOOGLE_OAUTH_CLIENT_SECRET: 'gsecret',
  MICROSOFT_OAUTH_CLIENT_ID: 'mid',
  MICROSOFT_OAUTH_CLIENT_SECRET: 'msecret',
  MICROSOFT_OAUTH_TENANT: 'common',
}
const NOW = new Date('2026-12-04T12:00:00Z')
const GSC = 'https://www.googleapis.com/auth/webmasters.readonly'

function setup(
  opts: { env?: Record<string, string | undefined>; apps?: Partial<Record<'google' | 'microsoft', ClientValues>>; handlers?: Handler[]; active?: (id: string) => boolean; relay?: RelayClient | null } = {},
) {
  const store = memoryOAuthStore()
  const { f, calls } = fakeFetch(opts.handlers ?? [])
  let clock = NOW
  let n = 0
  const deps: HostOAuthDeps = {
    store,
    seal: grantSeal('master-key-for-tests'),
    fetch: f,
    env: opts.env ?? ENV,
    apps: { read: async (p) => opts.apps?.[p] ?? null },
    origin: 'https://os.example.com',
    isActive: async (id) => (opts.active ? opts.active(id) : true),
    relay: opts.relay ?? null,
    now: () => clock,
    newId: () => `00000000-0000-4000-8000-00000000000${++n}`,
  }
  const host = createHostOAuth(async () => deps)
  return { host, store, deps, calls, setNow: (d: Date) => (clock = d) }
}

const googleToken =
  (tokens: Record<string, unknown> = {}): Handler =>
  (c) =>
    c.url.href === 'https://oauth2.googleapis.com/token'
      ? json(200, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3600, id_token: idToken({ email: 'ana@example.com' }), ...tokens })
      : null

async function connect(host: ReturnType<typeof setup>['host'], moduleId = 'search-console', ownerId = 'ana') {
  const client = host.client(moduleId, { providers: { google: { scopes: [GSC] } } })
  const start = await client.start({ ownerId, provider: 'google', returnTo: '/m/seo?connected=google' })
  const u = new URL(start.authorizationUrl)
  return { client, u, state: u.searchParams.get('state')! }
}

describe('client settings', () => {
  it('reads the generic names; a missing one is named', () => {
    expect(resolveClientSettings('google', ENV, null)).toMatchObject({ configured: true, usesFormerNames: false })
    expect(resolveClientSettings('google', { GOOGLE_OAUTH_CLIENT_ID: 'gid' }, null)).toMatchObject({ configured: false, missing: ['GOOGLE_OAUTH_CLIENT_SECRET'] })
  })

  it('accepts the former calendar names only when no generic name is set, and says so', () => {
    const former = { GOOGLE_CALENDAR_CLIENT_ID: 'gid', GOOGLE_CALENDAR_CLIENT_SECRET: 'gs' }
    const r = resolveClientSettings('google', former, null)
    expect(r).toMatchObject({ configured: true, usesFormerNames: true, values: { clientId: 'gid', clientSecret: 'gs' } })
  })

  it('refuses a half rename and conflicting values instead of guessing', () => {
    const half = resolveClientSettings('google', { GOOGLE_OAUTH_CLIENT_ID: 'gid', GOOGLE_CALENDAR_CLIENT_ID: 'gid', GOOGLE_CALENDAR_CLIENT_SECRET: 'gs' }, null)
    expect(half).toMatchObject({ configured: false, missing: ['GOOGLE_OAUTH_CLIENT_SECRET'] })
    const conflict = resolveClientSettings('google', { ...ENV, GOOGLE_CALENDAR_CLIENT_ID: 'other' }, null)
    expect(conflict.configured).toBe(false)
    expect(conflict.conflict).toMatch(/GOOGLE_OAUTH_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_ID differ/)
  })
})

describe('client settings: Settings → Sign-in apps next to the server env', () => {
  const stored: ClientValues = { clientId: 'gid', clientSecret: 'gsecret', tenant: null }

  it('only the server: the env, source server; nothing: source null', () => {
    expect(resolveClientSettings('google', ENV, null)).toMatchObject({ configured: true, source: 'server' })
    expect(resolveClientSettings('google', {}, null)).toMatchObject({ configured: false, source: null, missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'] })
  })

  it('only Settings: the stored app, source settings', () => {
    expect(resolveClientSettings('google', {}, stored)).toMatchObject({ configured: true, source: 'settings', values: stored })
  })

  it('both with equal values: fine', () => {
    expect(resolveClientSettings('google', ENV, stored)).toMatchObject({ configured: true, conflict: null, values: stored })
  })

  it('both with different values (or the server half set): a conflict naming the provider', () => {
    for (const env of [{ ...ENV, GOOGLE_OAUTH_CLIENT_SECRET: 'other' }, { GOOGLE_OAUTH_CLIENT_ID: 'gid' }]) {
      const r = resolveClientSettings('google', env, stored)
      expect(r).toMatchObject({ configured: false, source: null, values: null })
      expect(r.conflict).toBe('Google sign-in is set on the server and in Settings with different values; remove one')
    }
    const ms = resolveClientSettings('microsoft', ENV, { clientId: 'mid', clientSecret: 'msecret', tenant: 'my-directory' })
    expect(ms.conflict).toMatch(/^Microsoft sign-in is set on the server and in Settings/)
  })
})

describe('declaring and starting', () => {
  it('start: S256 PKCE, the identity scopes plus the module’s, offline access, the generic callback', async () => {
    const { host } = setup()
    const { u } = await connect(host)
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(u.searchParams.get('client_id')).toBe('gid')
    expect(u.searchParams.get('redirect_uri')).toBe('https://os.example.com/api/oauth/google/callback')
    expect(u.searchParams.get('scope')).toBe(`openid email ${GSC}`)
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('access_type')).toBe('offline')
    expect(u.searchParams.get('prompt')).toBe('consent')
  })

  it('a module’s own callback path is used when it declares one (a URL that must stay)', async () => {
    const { host } = setup()
    const client = host.client('calendar', { providers: { microsoft: { scopes: ['Calendars.ReadWrite'], callbackPath: '/api/calendar/oauth/microsoft/callback' } } })
    const u = new URL((await client.start({ ownerId: 'ana', provider: 'microsoft', returnTo: '/m/calendar' })).authorizationUrl)
    expect(u.origin + u.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
    expect(u.searchParams.get('redirect_uri')).toBe('https://os.example.com/api/calendar/oauth/microsoft/callback')
    expect(u.searchParams.get('scope')).toBe('offline_access User.Read Calendars.ReadWrite')
    expect(u.searchParams.get('response_mode')).toBe('query')
  })

  it('refuses a provider the module did not declare, an unsafe returnTo and a bad declaration', async () => {
    const { host } = setup()
    const client = host.client('search-console', { providers: { google: { scopes: [GSC] } } })
    await expect(client.start({ ownerId: 'ana', provider: 'microsoft', returnTo: '/x' })).rejects.toThrow(/did not declare microsoft/)
    await expect(client.start({ ownerId: 'ana', provider: 'apple', returnTo: '/x' })).rejects.toThrow(/provider must be one of google, microsoft/)
    await expect(client.start({ ownerId: 'ana', provider: 'google', returnTo: '//evil.example' })).rejects.toThrow(/returnTo/)
    expect(() => host.client('x', { providers: {} })).toThrow(/declares no provider/)
    expect(() => host.client('x', { providers: { google: { scopes: [GSC], callbackPath: 'https://evil.example/cb' } } })).toThrow(/callbackPath/)
  })

  it('not configured: fails loud naming the settings; status lists them per declared provider', async () => {
    const { host } = setup({ env: { GOOGLE_OAUTH_CLIENT_ID: 'gid' } })
    const client = host.client('search-console', { providers: { google: { scopes: [GSC] } } })
    const err = await client.start({ ownerId: 'ana', provider: 'google', returnTo: '/x' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OAuthError)
    expect((err as OAuthError).code).toBe('not_configured')
    expect((err as Error).message).toBe('Google sign-in is not set up yet: an admin adds it in Settings → Sign-in apps.')
    expect(await client.providers()).toEqual([
      { provider: 'google', label: 'Google', configured: false, missing: ['GOOGLE_OAUTH_CLIENT_SECRET'], usesFormerNames: false, conflict: null, source: null, via: null, relayReason: RELAY_NOT_CONFIGURED },
    ])
  })

  it('signs in with the app stored in Settings when the server has none', async () => {
    const { host } = setup({ env: {}, apps: { google: { clientId: 'stored-id', clientSecret: 'stored-secret', tenant: null } } })
    const { client, u } = await connect(host)
    expect(u.searchParams.get('client_id')).toBe('stored-id')
    expect((await client.providers())[0]).toMatchObject({ configured: true, source: 'settings', conflict: null })
  })

  it('server and Settings with different values: refused naming the provider, neither is used', async () => {
    const { host } = setup({ apps: { google: { clientId: 'other-id', clientSecret: 'gsecret', tenant: null } } })
    const client = host.client('search-console', { providers: { google: { scopes: [GSC] } } })
    await expect(client.start({ ownerId: 'ana', provider: 'google', returnTo: '/x' })).rejects.toThrow(
      'Google sign-in is set on the server and in Settings with different values; remove one.',
    )
    expect((await client.providers())[0]).toMatchObject({ configured: false, source: null })
  })
})

describe('the callback', () => {
  it('exchanges the code with the verifier, seals the grant, calls the module, takes the state once', async () => {
    let tokenBody = new URLSearchParams()
    const connected: string[] = []
    const { host, store, deps } = setup({
      handlers: [
        (c) => {
          const r = googleToken()(c)
          if (r) tokenBody = new URLSearchParams(c.body)
          return r
        },
      ],
    })
    const client = host.client('search-console', { providers: { google: { scopes: [GSC] } }, onConnected: async (g) => void connected.push(`${g.ownerId}:${g.accountEmail}`) })
    const start = await client.start({ ownerId: 'ana', provider: 'google', returnTo: '/m/seo?connected=google' })
    const u = new URL(start.authorizationUrl)
    const state = u.searchParams.get('state')!
    const out = await host.completeCallback({ provider: 'google', state, code: 'the-code', signedInAs: 'ana' })
    expect(out.returnTo).toBe('/m/seo?connected=google')
    expect(tokenBody.get('grant_type')).toBe('authorization_code')
    expect(tokenBody.get('redirect_uri')).toBe('https://os.example.com/api/oauth/google/callback')
    expect(pkceChallenge(tokenBody.get('code_verifier')!)).toBe(u.searchParams.get('code_challenge'))
    expect(connected).toEqual(['ana:ana@example.com'])
    const row = [...store.grants.values()][0]!
    expect(row).toMatchObject({ moduleId: 'search-console', ownerId: 'ana', provider: 'google', scopes: ['openid', 'email', GSC] })
    expect(row.refreshTokenSealed).not.toContain('ref-1')
    expect(deps.seal.open(row.refreshTokenSealed, row.id, 'refresh')).toBe('ref-1')
    expect(await client.grant('ana', 'google')).toMatchObject({ accountEmail: 'ana@example.com', scopes: ['openid', 'email', GSC] })
    await expect(host.completeCallback({ provider: 'google', state, code: 'the-code', signedInAs: 'ana' })).rejects.toThrow(/expired or was used/)
  })

  it('refuses a sign-in whose granted scope misses the module’s (a permission unticked on Google’s screen), keeping no grant', async () => {
    const { host, store } = setup({ handlers: [googleToken({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' })] })
    const { state } = await connect(host)
    await expect(host.completeCallback({ provider: 'google', state, code: 'c', signedInAs: 'ana' })).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/did not allow access to Search Console.*tick every box/),
    })
    expect(store.grants.size).toBe(0)
  })

  it('accepts Google’s renamed identity scopes when the module scope is granted', async () => {
    const { host, store } = setup({ handlers: [googleToken({ scope: `openid https://www.googleapis.com/auth/userinfo.email ${GSC}` })] })
    const { state } = await connect(host)
    await host.completeCallback({ provider: 'google', state, code: 'c', signedInAs: 'ana' })
    expect(store.grants.size).toBe(1)
  })

  it('refuses another signed-in person, a provider mismatch, a provider refusal and a missing refresh token', async () => {
    const { host } = setup({ handlers: [googleToken({ refresh_token: undefined })] })
    const a = await connect(host)
    await expect(host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: 'ben' })).rejects.toThrow(/started by someone else/)
    const b = await connect(host)
    await expect(host.completeCallback({ provider: 'microsoft', state: b.state, code: 'c', signedInAs: null })).rejects.toThrow(/expired or was used/)
    const c = await connect(host)
    await expect(host.completeCallback({ provider: 'google', state: c.state, code: null, signedInAs: null, error: 'access_denied' })).rejects.toThrow(
      /Google did not allow access \(access_denied\)/,
    )
    const d = await connect(host)
    await expect(host.completeCallback({ provider: 'google', state: d.state, code: 'c', signedInAs: null })).rejects.toThrow(/no refresh token/)
  })

  it('a token endpoint error carries its code, never the secret', async () => {
    const { host } = setup({ handlers: [(c) => (c.url.pathname === '/token' ? json(400, { error: 'invalid_grant', error_description: 'Bad code' }) : null)] })
    const a = await connect(host)
    const err = (await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null }).catch((e: unknown) => e)) as Error
    expect(err.message).toMatch(/invalid_grant: Bad code/)
    expect(err.message).not.toContain('gsecret')
  })

  it('refuses when the module that started it is switched off', async () => {
    const { host } = setup({ handlers: [googleToken()], active: (id) => id !== 'search-console' })
    const a = await connect(host)
    await expect(host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('Microsoft: the account address comes from /me', async () => {
    const { host } = setup({
      handlers: [
        (c) => (c.url.pathname.endsWith('/oauth2/v2.0/token') ? json(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600 }) : null),
        (c) => (c.url.pathname === '/v1.0/me' ? json(200, { mail: null, userPrincipalName: 'ana@contoso.com' }) : null),
      ],
    })
    const client = host.client('calendar', { providers: { microsoft: { scopes: ['Calendars.ReadWrite'] } } })
    const state = new URL((await client.start({ ownerId: 'ana', provider: 'microsoft', returnTo: '/m/calendar' })).authorizationUrl).searchParams.get('state')!
    const out = await host.completeCallback({ provider: 'microsoft', state, code: 'c', signedInAs: 'ana' })
    expect(out.grant.accountEmail).toBe('ana@contoso.com')
  })

  it('a reconnect replaces the tokens and keeps the grant id', async () => {
    let n = 0
    const { host, store } = setup({ handlers: [(c) => googleToken({ refresh_token: `ref-${++n}` })(c)] })
    const a = await connect(host)
    const first = await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })
    const b = await connect(host)
    const second = await host.completeCallback({ provider: 'google', state: b.state, code: 'c', signedInAs: null })
    expect(second.grant.id).toBe(first.grant.id)
    expect(store.grants.size).toBe(1)
  })
})

describe('access tokens', () => {
  it('gives the stored access token while valid, refreshes when due (with the grant’s scopes) and re-seals a rotated refresh token', async () => {
    const refreshes: URLSearchParams[] = []
    const { host, store, deps, setNow } = setup({
      handlers: [
        (c) => {
          if (c.url.href !== 'https://oauth2.googleapis.com/token') return null
          const body = new URLSearchParams(c.body)
          if (body.get('grant_type') === 'refresh_token') {
            refreshes.push(body)
            return json(200, { access_token: 'acc-2', refresh_token: 'ref-2', expires_in: 3600 })
          }
          return googleToken()(c)
        },
      ],
    })
    const a = await connect(host)
    await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })
    expect(await a.client.accessToken('ana', 'google')).toBe('acc-1')
    expect(refreshes).toHaveLength(0)
    setNow(new Date(NOW.getTime() + 3600_000))
    expect(await a.client.accessToken('ana', 'google')).toBe('acc-2')
    expect(refreshes[0]!.get('refresh_token')).toBe('ref-1')
    expect(refreshes[0]!.get('scope')).toBe(`openid email ${GSC}`)
    const row = [...store.grants.values()][0]!
    expect(deps.seal.open(row.refreshTokenSealed, row.id, 'refresh')).toBe('ref-2')
  })

  it('a grant Google withdrew (invalid_grant on refresh) is `revoked`; any other refusal stays `upstream`', async () => {
    let refusal: Record<string, string> = { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }
    const { host, setNow } = setup({
      handlers: [
        (c) => {
          if (c.url.href !== 'https://oauth2.googleapis.com/token') return null
          if (new URLSearchParams(c.body).get('grant_type') === 'refresh_token') return json(400, refusal)
          return googleToken()(c)
        },
      ],
    })
    const a = await connect(host)
    await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })
    setNow(new Date(NOW.getTime() + 3600_000))
    await expect(a.client.accessToken('ana', 'google')).rejects.toMatchObject({ code: 'revoked', message: expect.stringMatching(/invalid_grant.*connect it again/) })
    refusal = { error: 'invalid_client' }
    await expect(a.client.accessToken('ana', 'google')).rejects.toMatchObject({ code: 'upstream', message: expect.stringMatching(/invalid_client/) })
  })

  it('a module only reaches its own grants; no grant is a loud not_found', async () => {
    const { host } = setup({ handlers: [googleToken()] })
    const a = await connect(host, 'search-console')
    await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })
    const other = host.client('analytics', { providers: { google: { scopes: ['x'] } } })
    await expect(other.accessToken('ana', 'google')).rejects.toMatchObject({ code: 'not_found' })
    expect(await other.grant('ana', 'google')).toBeNull()
  })

  it('disconnect deletes the stored tokens', async () => {
    const { host, store } = setup({ handlers: [googleToken()] })
    const a = await connect(host)
    await host.completeCallback({ provider: 'google', state: a.state, code: 'c', signedInAs: null })
    expect(await a.client.disconnect('ana', 'google')).toBe(true)
    expect(store.grants.size).toBe(0)
    expect(await a.client.disconnect('ana', 'google')).toBe(false)
  })

  it('importGrant: a module moves tokens it held itself into the host once (same id), never overwriting', async () => {
    const { host, store, deps } = setup()
    const client = host.client('calendar', { providers: { google: { scopes: ['https://www.googleapis.com/auth/calendar.events'] } } })
    const input = {
      id: '11111111-1111-4111-8111-111111111111',
      ownerId: 'ana',
      provider: 'google' as const,
      scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'],
      accountEmail: 'ana@gmail.com',
      refreshToken: 'legacy-ref',
      accessToken: 'legacy-acc',
      accessExpiresAt: new Date(NOW.getTime() + 600_000),
      createdAt: new Date('2026-12-01T00:00:00Z'),
    }
    expect(await client.importGrant(input)).toBe('imported')
    expect(await client.importGrant({ ...input, refreshToken: 'other' })).toBe('exists')
    const row = store.grants.get(input.id)!
    expect(deps.seal.open(row.refreshTokenSealed, row.id, 'refresh')).toBe('legacy-ref')
    expect(await client.accessToken('ana', 'google')).toBe('legacy-acc')
  })
})
