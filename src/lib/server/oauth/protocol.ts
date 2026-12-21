import type { ClientConfig, OAuthProviderId } from './providers'
import { createHash, randomBytes } from 'node:crypto'
import { OAuthError } from './errors'
import { PROVIDER_LABEL } from './providers'

/**
 * The OAuth wire protocol (moved from modules/calendar/sync/oauth.ts, plan/phase-seo-modules.md S5):
 * authorization code + PKCE (S256), code → tokens, refresh, and the signed-in account's address.
 * Pure HTTP: no store, nothing kept.
 */

export type Fetch = typeof fetch

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: pkceChallenge(verifier) }
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function newState(): string {
  return randomBytes(24).toString('base64url')
}

export function authorizationUrl(cfg: ClientConfig, input: { redirectUri: string; scopes: readonly string[]; state: string; challenge: string }): string {
  const u = new URL(cfg.authorizeUrl)
  u.searchParams.set('client_id', cfg.clientId)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('redirect_uri', input.redirectUri)
  u.searchParams.set('scope', input.scopes.join(' '))
  u.searchParams.set('state', input.state)
  u.searchParams.set('code_challenge', input.challenge)
  u.searchParams.set('code_challenge_method', 'S256')
  for (const [k, v] of Object.entries(cfg.authorizeParams)) u.searchParams.set(k, v)
  return u.href
}

/**
 * `grantedScopes`: the token answer's `scope` (space-separated) as the provider granted it. Google's
 * consent screen lets a person untick a permission, so it can be less than was asked. null = the
 * answer had no `scope`, which RFC 6749 §5.1 defines as exactly the requested scopes.
 */
export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: Date; idToken: string | null; grantedScopes: string[] | null }

/** The token answer's `scope` field as a list; null when absent (RFC 6749 §5.1: as requested). */
export function grantedScopesOf(scope: unknown): string[] | null {
  if (typeof scope !== 'string') return null
  return scope.split(/\s+/).filter(Boolean)
}

/**
 * The `needed` scopes a sign-in did not grant (none when the provider listed no `scope`: then it
 * granted exactly what was asked). Only module scopes go in here: identity scopes come back renamed
 * (Google answers `email` as `…/auth/userinfo.email`), and their presence is checked by the refresh
 * token and the account address instead.
 */
export function scopesNotGranted(needed: readonly string[], granted: readonly string[] | null): string[] {
  if (granted === null) return []
  return needed.filter((s) => !granted.includes(s))
}

type TokenAnswer = { ok: true; tokens: TokenSet } | { ok: false; status: number; error: string; message: string }

/** One token-endpoint call; a refusal comes back as the provider's error code (never the request: it carries the secret and the code). */
async function tokenAnswer(cfg: ClientConfig, body: Record<string, string>, f: Fetch, now: Date, what: string): Promise<TokenAnswer> {
  const label = PROVIDER_LABEL[cfg.provider]
  const res = await f(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...body }).toString(),
  })
  const text = await res.text()
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new OAuthError('upstream', `${label} ${what} answered ${res.status} with no JSON`)
  }
  if (!res.ok || typeof data.access_token !== 'string') {
    const code = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`
    const desc = typeof data.error_description === 'string' ? `: ${data.error_description.slice(0, 200)}` : ''
    return { ok: false, status: res.status, error: code, message: `${label} ${what} failed (${code}${desc})` }
  }
  const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : Number(data.expires_in)
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new OAuthError('upstream', `${label} ${what}: no expires_in`)
  return {
    ok: true,
    tokens: {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expiresAt: new Date(now.getTime() + expiresIn * 1000),
      idToken: typeof data.id_token === 'string' ? data.id_token : null,
      grantedScopes: grantedScopesOf(data.scope),
    },
  }
}

async function tokenRequest(cfg: ClientConfig, body: Record<string, string>, f: Fetch, now: Date, what: string): Promise<TokenSet> {
  const a = await tokenAnswer(cfg, body, f, now, what)
  if (!a.ok) throw new OAuthError('upstream', a.message)
  return a.tokens
}

/** The callback's code → tokens (PKCE verifier included). A sign-in without a refresh token fails loud. */
export async function exchangeCode(
  cfg: ClientConfig,
  input: { code: string; verifier: string; redirectUri: string; scopes: readonly string[] },
  f: Fetch,
  now: Date,
): Promise<TokenSet & { refreshToken: string }> {
  const t = await tokenRequest(
    cfg,
    { grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier, redirect_uri: input.redirectUri, scope: input.scopes.join(' ') },
    f,
    now,
    'sign-in',
  )
  if (!t.refreshToken) throw new OAuthError('upstream', `${PROVIDER_LABEL[cfg.provider]} gave no refresh token: connect again and allow offline access`)
  return { ...t, refreshToken: t.refreshToken }
}

/**
 * A fresh access token; the provider may rotate the refresh token (Microsoft does). A grant the provider
 * withdrew (`invalid_grant`: access removed in the account, password changed, token expired) fails as
 * `revoked`, so a module can offer connecting again instead of reporting a fault.
 */
export async function refreshAccess(cfg: ClientConfig, refreshToken: string, scopes: readonly string[], f: Fetch, now: Date): Promise<TokenSet> {
  const a = await tokenAnswer(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken, scope: scopes.join(' ') }, f, now, 'token refresh')
  if (a.ok) return a.tokens
  if (a.error === 'invalid_grant') throw new OAuthError('revoked', `${a.message}: the account’s access was withdrawn, connect it again.`)
  throw new OAuthError('upstream', a.message)
}

/** The `email` claim of an id token straight from the token endpoint (TLS, our own client: no signature check needed for a label). */
export function emailFromIdToken(idToken: string | null): string | null {
  if (!idToken) return null
  const part = idToken.split('.')[1]
  if (!part) return null
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { email?: unknown }
    return typeof claims.email === 'string' ? claims.email : null
  } catch {
    return null
  }
}

/** The signed-in account's address (Google: the id token; Microsoft: Graph /me). */
export async function accountEmail(provider: OAuthProviderId, tokens: TokenSet, f: Fetch): Promise<string | null> {
  if (provider === 'google') return emailFromIdToken(tokens.idToken)
  const res = await f('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', {
    headers: { accept: 'application/json', authorization: `Bearer ${tokens.accessToken}` },
  })
  if (!res.ok) {
    let detail: string
    try {
      const e = ((await res.json()) as { error?: { message?: unknown } | string }).error
      detail = typeof e === 'string' ? e : typeof e?.message === 'string' ? e.message.slice(0, 200) : ''
    } catch {
      detail = '' // no JSON body: the status alone
    }
    throw new OAuthError('upstream', `${PROVIDER_LABEL[provider]} profile read failed (HTTP ${res.status}${detail ? `: ${detail}` : ''})`)
  }
  const me = (await res.json()) as { mail?: string | null; userPrincipalName?: string | null }
  return me.mail ?? me.userPrincipalName ?? null
}

/**
 * A refresh whose refusal is an answer, not a throw (the sign-in relay, plan/phase-connect-relay.md §3):
 * `revoked` when the provider says the grant is gone (`invalid_grant`), `refused` for any other
 * provider refusal (its message names the code). `scopes` null or empty: no scope parameter, the
 * provider refreshes what was granted.
 */
export type RefreshOutcome = { kind: 'ok'; tokens: TokenSet } | { kind: 'revoked'; message: string } | { kind: 'refused'; message: string }

export async function refreshGrant(cfg: ClientConfig, refreshToken: string, scopes: readonly string[] | null, f: Fetch, now: Date): Promise<RefreshOutcome> {
  const body: Record<string, string> = { grant_type: 'refresh_token', refresh_token: refreshToken }
  if (scopes && scopes.length > 0) body.scope = scopes.join(' ')
  const a = await tokenAnswer(cfg, body, f, now, 'token refresh')
  if (a.ok) return { kind: 'ok', tokens: a.tokens }
  return a.error === 'invalid_grant' ? { kind: 'revoked', message: a.message } : { kind: 'refused', message: a.message }
}
