import { describe, expect, it } from 'vitest'
import { OAuthError } from './errors'
import { createRelayClient, HOSTED_RELAY_UNAVAILABLE, RELAY_PATHS, type RelayRequest, type RelayResponse } from './relay'
import { grantSeal } from './seal'
import { createHostOAuth, type HostOAuthDeps } from './service'
import { memoryOAuthStore } from './store'

/** The host OAuth service's relay way (plan/phase-connect-relay.md §4). */

const GSC = 'https://www.googleapis.com/auth/webmasters.readonly'
const NOW = new Date('2026-12-04T12:00:00Z')
const ENV = { GOOGLE_OAUTH_CLIENT_ID: 'gid', GOOGLE_OAUTH_CLIENT_SECRET: 'gsecret' }
const ok = (body: unknown): RelayResponse => ({ status: 200, text: JSON.stringify(body) })

function setup(opts: { env?: Record<string, string | undefined>; handlers?: Record<string, (req: RelayRequest) => RelayResponse>; providerFetch?: typeof fetch; hosted?: boolean; noRelay?: boolean } = {}) {
  const sent: RelayRequest[] = []
  const handlers: Record<string, (req: RelayRequest) => RelayResponse> = {
    [`GET ${RELAY_PATHS.offer}`]: () => ok({ providers: [{ provider: 'google', scopes: ['openid', 'email', GSC] }] }),
    [`POST ${RELAY_PATHS.start}`]: () => ok({ authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?relay=1', expiresAt: '2026-12-04T12:10:00Z' }),
    [`POST ${RELAY_PATHS.redeem}`]: () =>
      ok({ provider: 'google', accessToken: 'r-acc-1', refreshToken: 'r-ref-1', expiresAt: '2026-12-04T13:00:00Z', scopes: ['openid', 'email', GSC], account: 'ana@example.com' }),
    ...opts.handlers,
  }
  const relay = createRelayClient(
    {
      ready: async () => null,
      send: async (req) => {
        sent.push(req)
        const h = handlers[`${req.method} ${req.path}`]
        if (!h) throw new Error(`unexpected relay request ${req.method} ${req.path}`)
        return h(req)
      },
      unauthorized: async () => {},
    },
    { now: () => NOW },
  )
  const providerCalls: string[] = []
  const store = memoryOAuthStore()
  let clock = NOW
  let n = 0
  const deps: HostOAuthDeps = {
    store,
    seal: grantSeal('master-key-for-tests'),
    fetch:
      opts.providerFetch ??
      ((async (input: string | URL | Request) => {
        providerCalls.push(String(input))
        throw new Error(`unexpected provider call ${String(input)}`)
      }) as typeof fetch),
    env: opts.env ?? {},
    apps: { read: async () => null },
    origin: 'https://os.example.com',
    isActive: async () => true,
    relay: opts.noRelay ? null : relay,
    hosted: opts.hosted ?? false,
    now: () => clock,
    newId: () => `00000000-0000-4000-8000-00000000000${++n}`,
  }
  const host = createHostOAuth(async () => deps)
  const client = host.client('search-console', { providers: { google: { scopes: [GSC] } } })
  return { host, client, store, deps, sent, handlers, providerCalls, setNow: (d: Date) => (clock = d) }
}

async function relayStart(h: ReturnType<typeof setup>, ownerId = 'ana') {
  const started = await h.client.start({ ownerId, provider: 'google', returnTo: '/m/search-console' })
  const state = [...h.store.states.values()].at(-1)!
  return { started, state }
}

async function relayConnected(h: ReturnType<typeof setup>) {
  const { state } = await relayStart(h)
  return h.host.completeRelay({ provider: 'google', state: state.state, handoff: 'h-1', signedInAs: 'ana' })
}

describe('host OAuth via the makers’ sign-in relay', () => {
  it('refuses a relay hand-over whose granted scopes miss the module’s, keeping no grant', async () => {
    const h = setup({
      handlers: {
        [`POST ${RELAY_PATHS.redeem}`]: () =>
          ok({ provider: 'google', accessToken: 'a', refreshToken: 'r', expiresAt: '2026-12-04T13:00:00Z', scopes: ['openid', 'https://www.googleapis.com/auth/userinfo.email'], account: 'ana@example.com' }),
      },
    })
    await expect(relayConnected(h)).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/did not allow access to Search Console/) })
    expect(h.store.grants.size).toBe(0)
  })

  it('no own app: status says relay; start goes to the relay with the instance state in returnTo', async () => {
    const h = setup()
    const { started, state } = await relayStart(h)
    expect(await h.client.providers()).toEqual([
      {
        provider: 'google',
        label: 'Google',
        configured: true,
        missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
        usesFormerNames: false,
        conflict: null,
        source: null,
        via: 'relay',
        relayReason: null,
      },
    ])
    expect(started.authorizationUrl).toBe('https://accounts.google.com/o/oauth2/v2/auth?relay=1')
    expect(state).toMatchObject({ moduleId: 'search-console', ownerId: 'ana', via: 'relay', returnTo: '/m/search-console', scopes: ['openid', 'email', GSC] })
    expect(JSON.parse(h.sent.find((r) => r.path === RELAY_PATHS.start)!.body)).toEqual({
      provider: 'google',
      scopes: ['openid', 'email', GSC],
      returnTo: `https://os.example.com/api/oauth/google/relay?s=${state.state}`,
    })
    expect(h.providerCalls).toHaveLength(0)
  })

  it('own app set: own way, the relay is not asked', async () => {
    const h = setup({ env: ENV })
    expect((await h.client.providers())[0]).toMatchObject({ via: 'own', relayReason: null, configured: true })
    await h.client.start({ ownerId: 'ana', provider: 'google', returnTo: '/x' })
    expect([...h.store.states.values()][0]!.via).toBe('own')
    expect(h.sent).toHaveLength(0)
  })

  it('relay does not offer a needed scope: not available, start fails loud with both reasons', async () => {
    const h = setup({ handlers: { [`GET ${RELAY_PATHS.offer}`]: () => ok({ providers: [{ provider: 'google', scopes: ['openid', 'email'] }] }) } })
    expect((await h.client.providers())[0]).toMatchObject({ configured: false, via: null, relayReason: `The makers’ sign-in relay does not offer ${GSC} for Google.` })
    const err = await h.client.start({ ownerId: 'ana', provider: 'google', returnTo: '/x' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OAuthError)
    expect((err as OAuthError).code).toBe('not_configured')
    expect((err as Error).message).toContain('eigenEnterprise’s sign-in is not available either')
  })

  it('relay callback: redeems the handoff, stores the grant sealed via relay, returns to the module page', async () => {
    const h = setup()
    const out = await relayConnected(h)
    expect(out.returnTo).toBe('/m/search-console')
    expect(out.grant).toMatchObject({ moduleId: 'search-console', ownerId: 'ana', provider: 'google', accountEmail: 'ana@example.com' })
    expect(JSON.parse(h.sent.find((r) => r.path === RELAY_PATHS.redeem)!.body)).toEqual({ handoff: 'h-1' })
    const row = [...h.store.grants.values()][0]!
    expect(row.via).toBe('relay')
    expect(row.refreshTokenSealed).not.toContain('r-ref-1')
    expect(h.deps.seal.open(row.refreshTokenSealed, row.id, 'refresh')).toBe('r-ref-1')
  })

  it('relay callback refuses another person, a used state, a missing handoff and an own-way state', async () => {
    const h = setup()
    const { state } = await relayStart(h)
    await expect(h.host.completeRelay({ provider: 'google', state: state.state, handoff: '', signedInAs: 'ana' })).rejects.toThrow(/no handoff/)
    await expect(h.host.completeRelay({ provider: 'google', state: state.state, handoff: 'h', signedInAs: 'bob' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(h.host.completeRelay({ provider: 'google', state: state.state, handoff: 'h', signedInAs: 'ana' })).rejects.toMatchObject({ code: 'invalid' })

    const own = setup({ env: ENV })
    await own.client.start({ ownerId: 'ana', provider: 'google', returnTo: '/x' })
    const ownState = [...own.store.states.values()][0]!
    await expect(own.host.completeRelay({ provider: 'google', state: ownState.state, handoff: 'h', signedInAs: 'ana' })).rejects.toThrow(/expired or was used/)
  })

  it('a relay grant refreshes through the relay (rotated refresh token stored), even once an own app is set', async () => {
    const h = setup({ handlers: { [`POST ${RELAY_PATHS.refresh}`]: () => ok({ accessToken: 'r-acc-2', expiresAt: '2026-12-04T15:00:00Z', refreshToken: 'r-ref-2' }) } })
    await relayConnected(h)
    h.deps.env = ENV
    h.setNow(new Date('2026-12-04T14:00:00Z'))
    expect(await h.client.accessToken('ana', 'google')).toBe('r-acc-2')
    expect(JSON.parse(h.sent.find((r) => r.path === RELAY_PATHS.refresh)!.body)).toEqual({ provider: 'google', refreshToken: 'r-ref-1' })
    expect(h.providerCalls).toHaveLength(0)
    const row = [...h.store.grants.values()][0]!
    expect(h.deps.seal.open(row.refreshTokenSealed, row.id, 'refresh')).toBe('r-ref-2')
  })

  it('grant_revoked from the relay fails loud like a revoked own grant', async () => {
    const h = setup({ handlers: { [`POST ${RELAY_PATHS.refresh}`]: () => ({ status: 409, text: JSON.stringify({ error: 'Google no longer accepts this connection: connect again', code: 'grant_revoked' }) }) } })
    await relayConnected(h)
    h.setNow(new Date('2026-12-04T14:00:00Z'))
    const err = await h.client.accessToken('ana', 'google').catch((e: unknown) => e)
    expect((err as OAuthError).code).toBe('upstream')
    expect((err as Error).message).toMatch(/grant_revoked/)
  })

  it('an own grant never refreshes through the relay', async () => {
    const tokenFetch = (async () =>
      new Response(JSON.stringify({ access_token: 'acc-2', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    const h = setup({ env: ENV, providerFetch: tokenFetch })
    await h.client.importGrant({
      id: '00000000-0000-4000-8000-0000000000aa',
      ownerId: 'ana',
      provider: 'google',
      scopes: ['openid', 'email', GSC],
      accountEmail: null,
      refreshToken: 'own-ref',
      accessToken: null,
      accessExpiresAt: null,
      createdAt: NOW,
    })
    expect(await h.client.accessToken('ana', 'google')).toBe('acc-2')
    expect(h.sent.filter((r) => r.path === RELAY_PATHS.refresh)).toHaveLength(0)
  })

  it('hosted, relay not reachable: status and start say only that eigenEnterprise’s sign-in isn’t reachable; the why is the cause', async () => {
    const h = setup({ hosted: true, handlers: { [`GET ${RELAY_PATHS.offer}`]: () => ({ status: 502, text: 'Bad Gateway' }) } })
    expect((await h.client.providers())[0]).toMatchObject({ configured: false, via: null, missing: [], relayReason: HOSTED_RELAY_UNAVAILABLE })
    const err = (await h.client.start({ ownerId: 'ana', provider: 'google', returnTo: '/m/search-console' }).catch((e: unknown) => e)) as OAuthError
    expect(err).toBeInstanceOf(OAuthError)
    expect(err.message).toBe(HOSTED_RELAY_UNAVAILABLE)
    expect(String((err.cause as Error).message)).toMatch(/HTTP 502/)
  })

  it('hosted without a relay configured: plain sentence, never CONNECT_RELAY_URL or Settings → Sign-in apps', async () => {
    const h = setup({ hosted: true, noRelay: true })
    expect((await h.client.providers())[0]!.relayReason).toBe(HOSTED_RELAY_UNAVAILABLE)
    const err = (await h.client.start({ ownerId: 'ana', provider: 'google', returnTo: '/m/search-console' }).catch((e: unknown) => e)) as Error
    expect(err.message).toBe(HOSTED_RELAY_UNAVAILABLE)
    expect(err.message).not.toMatch(/CONNECT_RELAY_URL|Sign-in apps/)
  })
})
