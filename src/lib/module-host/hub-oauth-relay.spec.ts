import { describe, expect, it, vi } from 'vitest'
import { OAuthError } from '$lib/server/oauth/errors'
import { resolveClientSettings, type OAuthProviderId } from '$lib/server/oauth/providers'
import { hostOAuthRelay } from './hub-services'

/**
 * The host's OAuth protocol as the sign-in relay (connect-hub, hikaru90/ee-mod-connect-hub, pinned in
 * modules.lock.json) gets it through `ctx.hub.oauthRelay`: the makers' client, PKCE, the authorization
 * URL, the code exchange with secret + verifier, the account address, the refresh pass-through and the
 * OAuth error mapping, against fake provider answers. The relay's own logic (states, handoffs, the
 * allowlist) is specced in its repo (connect-routes.spec.ts) over the SDK test kernel.
 */

const env = {
  GOOGLE_OAUTH_CLIENT_ID: 'makers-google-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'makers-google-secret',
  MICROSOFT_OAUTH_CLIENT_ID: 'makers-ms-id',
  MICROSOFT_OAUTH_CLIENT_SECRET: 'makers-ms-secret',
  MICROSOFT_OAUTH_TENANT: 'common',
}
const NOW = new Date('2026-12-10T10:00:00Z')
const REDIRECT = 'https://os.makers.example/api/hub/connect/google/callback'
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`

const client = (p: OAuthProviderId) => hostOAuthRelay.client(p, resolveClientSettings(p, env, null))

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

describe('hostOAuthRelay (ctx.hub.oauthRelay)', () => {
  it('names the providers and their identity scopes', () => {
    expect(hostOAuthRelay.label('google')).toBe('Google')
    expect(hostOAuthRelay.identityScopes('google')).toEqual(expect.arrayContaining(['openid', 'email']))
    expect(hostOAuthRelay.identityScopes('microsoft').length).toBeGreaterThan(0)
  })

  it('a client without the makers’ app is the host’s not_configured error, mapped by oauthError', () => {
    const err = (() => {
      try {
        hostOAuthRelay.client('google', resolveClientSettings('google', {}, null))
        return null
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(OAuthError)
    expect(hostOAuthRelay.oauthError(err)).toMatchObject({ code: 'not_configured' })
    expect(hostOAuthRelay.oauthError(new Error('other'))).toBeNull()
  })

  it('builds the authorization URL with the PKCE challenge, state, scopes and redirect', () => {
    const pkce = hostOAuthRelay.newPkce()
    const state = hostOAuthRelay.newState()
    expect(pkce.verifier.length).toBeGreaterThan(20)
    expect(state).not.toBe(hostOAuthRelay.newState())
    const url = new URL(
      hostOAuthRelay.authorizationUrl(client('google'), { redirectUri: REDIRECT, scopes: ['openid', 'email'], state, challenge: pkce.challenge }),
    )
    expect(url.searchParams.get('client_id')).toBe('makers-google-id')
    expect(url.searchParams.get('code_challenge')).toBe(pkce.challenge)
    expect(url.searchParams.get('state')).toBe(state)
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
    expect(url.searchParams.get('scope')).toContain('email')
  })

  it('exchanges a code with the secret + verifier and reads the account from the id token', async () => {
    const tf = tokenFetch([{ status: 200, body: { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, id_token: idToken('ana@acme.example') } }])
    const tokens = await hostOAuthRelay.exchangeCode(client('google'), { code: 'c0de', verifier: 'v'.repeat(43), redirectUri: REDIRECT, scopes: ['openid', 'email'] }, tf.f, NOW)
    expect(tokens).toMatchObject({ accessToken: 'at-1', refreshToken: 'rt-1' })
    expect(tokens.expiresAt?.getTime()).toBe(NOW.getTime() + 3600_000)
    const sent = tf.calls[0]!.body
    expect(sent.get('client_secret')).toBe('makers-google-secret')
    expect(sent.get('code')).toBe('c0de')
    expect(sent.get('code_verifier')).toBe('v'.repeat(43))
    expect(sent.get('redirect_uri')).toBe(REDIRECT)
    expect(await hostOAuthRelay.accountEmail('google', tokens, tf.f)).toBe('ana@acme.example')
  })

  it('a refused code exchange is the host’s OAuth error', async () => {
    const tf = tokenFetch([{ status: 400, body: { error: 'invalid_grant' } }])
    const err = await hostOAuthRelay
      .exchangeCode(client('google'), { code: 'c', verifier: 'v'.repeat(43), redirectUri: REDIRECT, scopes: [] }, tf.f, NOW)
      .catch((e: unknown) => e)
    expect(hostOAuthRelay.oauthError(err)).not.toBeNull()
  })

  it('refresh passes through: Microsoft’s rotated token comes back; invalid_grant is revoked, another refusal refused', async () => {
    const tf = tokenFetch([
      { status: 200, body: { access_token: 'at-2', refresh_token: 'rt-rotated', expires_in: 3600 } },
      { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } },
      { status: 400, body: { error: 'invalid_client' } },
    ])
    const ok = await hostOAuthRelay.refreshGrant(client('microsoft'), 'rt-1', ['offline_access', 'Calendars.ReadWrite'], tf.f, NOW)
    expect(ok).toMatchObject({ kind: 'ok', tokens: { accessToken: 'at-2', refreshToken: 'rt-rotated' } })
    expect(tf.calls[0]!.url).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/token')
    expect(tf.calls[0]!.body.get('client_secret')).toBe('makers-ms-secret')
    expect(tf.calls[0]!.body.get('scope')).toBe('offline_access Calendars.ReadWrite')
    expect((await hostOAuthRelay.refreshGrant(client('google'), 'rt-1', null, tf.f, NOW)).kind).toBe('revoked')
    expect((await hostOAuthRelay.refreshGrant(client('google'), 'rt-1', null, tf.f, NOW)).kind).toBe('refused')
    expect(tf.calls[1]!.body.has('scope')).toBe(false)
  })

  it('reads a Microsoft account from Graph', async () => {
    const tf = tokenFetch([])
    expect(await hostOAuthRelay.accountEmail('microsoft', { accessToken: 'at', refreshToken: null, expiresAt: null, scopes: null } as never, tf.f)).toBe('ana@contoso.example')
  })
})
