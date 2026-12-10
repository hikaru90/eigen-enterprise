import { describe, expect, it } from 'vitest'
import { OAuthError } from './errors'
import { createRelayClient, RELAY_NOT_CONFIGURED, RELAY_PATHS, signInWay, type RelayIdentity, type RelayRequest, type RelayResponse } from './relay'

const GSC = 'https://www.googleapis.com/auth/webmasters.readonly'
const NOW = new Date('2026-12-10T12:00:00Z')

/** A fake signed line to the relay: each request answered by a handler; unmatched requests fail loudly. */
function fakeIdentity(handlers: Record<string, (req: RelayRequest) => RelayResponse>, opts: { notReady?: string } = {}) {
  const sent: RelayRequest[] = []
  let unauthorized = 0
  const identity: RelayIdentity = {
    ready: async () => opts.notReady ?? null,
    send: async (req) => {
      sent.push(req)
      const h = handlers[`${req.method} ${req.path}`]
      if (!h) throw new Error(`unexpected relay request ${req.method} ${req.path}`)
      return h(req)
    },
    unauthorized: async () => void unauthorized++,
  }
  return { identity, sent, unauthorizedCalls: () => unauthorized }
}

const ok = (body: unknown): RelayResponse => ({ status: 200, text: JSON.stringify(body) })
const OFFER = ok({ providers: [{ provider: 'google', scopes: ['openid', 'email', GSC] }, { provider: 'apple', scopes: ['x'] }] })

describe('sign-in relay client', () => {
  it('availability: offered with every scope → ok; a missing scope or provider is named', async () => {
    const { identity } = fakeIdentity({ [`GET ${RELAY_PATHS.offer}`]: () => OFFER })
    const relay = createRelayClient(identity, { now: () => NOW })
    expect(await relay.availability('google', ['openid', 'email', GSC])).toEqual({ ok: true })
    expect(await relay.availability('google', ['openid', 'https://www.googleapis.com/auth/calendar.events'])).toEqual({
      ok: false,
      reason: 'The makers’ sign-in relay does not offer https://www.googleapis.com/auth/calendar.events for Google.',
    })
    expect(await relay.availability('microsoft', ['User.Read'])).toEqual({ ok: false, reason: 'The makers’ sign-in relay does not offer Microsoft sign-in.' })
  })

  it('caches a successful offer for its TTL, never a failure', async () => {
    let clock = NOW
    let status = 503
    const { identity, sent } = fakeIdentity({ [`GET ${RELAY_PATHS.offer}`]: () => (status === 200 ? OFFER : { status, text: 'down' }) })
    const relay = createRelayClient(identity, { now: () => clock, offerTtlMs: 60_000 })
    expect((await relay.offer()).ok).toBe(false)
    status = 200
    expect((await relay.offer()).ok).toBe(true)
    expect((await relay.offer()).ok).toBe(true)
    expect(sent).toHaveLength(2)
    clock = new Date(NOW.getTime() + 61_000)
    await relay.offer()
    expect(sent).toHaveLength(3)
  })

  it('an unregistered install is the reason, and nothing is sent', async () => {
    const { identity, sent } = fakeIdentity({}, { notReady: 'Registering this install with the makers’ hub failed.' })
    const relay = createRelayClient(identity)
    expect(await relay.availability('google', ['openid'])).toEqual({
      ok: false,
      reason: 'This install is not registered with the makers’ hub: Registering this install with the makers’ hub failed.',
    })
    expect(sent).toHaveLength(0)
  })

  it('start / redeem send the contract bodies and parse the answers', async () => {
    const { identity, sent } = fakeIdentity({
      [`POST ${RELAY_PATHS.start}`]: () => ok({ authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?x=1', expiresAt: '2026-12-10T12:10:00Z' }),
      [`POST ${RELAY_PATHS.redeem}`]: () =>
        ok({ provider: 'google', accessToken: 'acc', refreshToken: 'ref', expiresAt: '2026-12-10T13:00:00Z', scopes: ['openid'], account: 'ana@example.com' }),
    })
    const relay = createRelayClient(identity)
    const s = await relay.start({ provider: 'google', scopes: ['openid', GSC], returnTo: 'https://os.example.com/api/oauth/google/relay?s=st' })
    expect(s).toEqual({ authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?x=1', expiresAt: new Date('2026-12-10T12:10:00Z') })
    expect(JSON.parse(sent[0]!.body)).toEqual({ provider: 'google', scopes: ['openid', GSC], returnTo: 'https://os.example.com/api/oauth/google/relay?s=st' })
    const t = await relay.redeem('h-1')
    expect(t).toMatchObject({ provider: 'google', accessToken: 'acc', refreshToken: 'ref', account: 'ana@example.com' })
    expect(JSON.parse(sent[1]!.body)).toEqual({ handoff: 'h-1' })
  })

  it('refresh: a rotated refresh token is returned; grant_revoked fails loud as a withdrawn grant', async () => {
    let answer: RelayResponse = ok({ accessToken: 'acc-2', expiresAt: '2026-12-10T13:00:00Z', refreshToken: 'ref-2' })
    const { identity, sent } = fakeIdentity({ [`POST ${RELAY_PATHS.refresh}`]: () => answer })
    const relay = createRelayClient(identity)
    expect(await relay.refresh('microsoft', 'ref-1')).toEqual({ accessToken: 'acc-2', expiresAt: new Date('2026-12-10T13:00:00Z'), refreshToken: 'ref-2' })
    expect(JSON.parse(sent[0]!.body)).toEqual({ provider: 'microsoft', refreshToken: 'ref-1' })
    answer = { status: 409, text: JSON.stringify({ error: 'grant_revoked' }) }
    const err = await relay.refresh('microsoft', 'ref-1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OAuthError)
    expect((err as Error).message).toMatch(/grant_revoked.*connect it again/)
  })

  it('401 asks the identity to register again; 404 says the relay is off; an answer with tokens never lands in the error', async () => {
    let answer: RelayResponse = { status: 401, text: '' }
    const { identity, unauthorizedCalls } = fakeIdentity({ [`POST ${RELAY_PATHS.redeem}`]: () => answer })
    const relay = createRelayClient(identity)
    await expect(relay.redeem('h')).rejects.toThrow(/does not know this install/)
    expect(unauthorizedCalls()).toBe(1)
    answer = { status: 404, text: '' }
    await expect(relay.redeem('h')).rejects.toMatchObject({ code: 'unavailable' })
    answer = ok({ provider: 'google', accessToken: 'secret-acc', refreshToken: 'secret-ref' })
    const err = (await relay.redeem('h').catch((e: unknown) => e)) as Error
    expect(err.message).toMatch(/unexpected shape/)
    expect(err.message).not.toContain('secret-')
  })
})

describe('which way a provider signs in', () => {
  const relayOffering = (ok: boolean) =>
    ({ availability: async () => (ok ? { ok: true } : { ok: false, reason: 'not offered' }) }) as unknown as Parameters<typeof signInWay>[1]

  it('own app first; else the relay when it offers; else the reason', async () => {
    expect(await signInWay({ configured: true, conflict: null }, relayOffering(true), 'google', [])).toEqual({ via: 'own', relayReason: null })
    expect(await signInWay({ configured: false, conflict: null }, relayOffering(true), 'google', [])).toEqual({ via: 'relay', relayReason: null })
    expect(await signInWay({ configured: false, conflict: null }, relayOffering(false), 'google', [])).toEqual({ via: null, relayReason: 'not offered' })
    expect(await signInWay({ configured: false, conflict: null }, null, 'google', [])).toEqual({ via: null, relayReason: RELAY_NOT_CONFIGURED })
  })

  it('a conflicting own app is not bypassed by the relay', async () => {
    expect(await signInWay({ configured: false, conflict: 'they differ' }, relayOffering(true), 'google', [])).toEqual({ via: null, relayReason: 'they differ' })
  })
})
