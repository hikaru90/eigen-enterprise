import type { ConnectHubStore, CountKind } from './store'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  OAUTH_PROVIDERS,
  type OAuthClient,
  type OAuthClientSettings,
  type OAuthFetch,
  type OAuthProviderId,
  type OAuthRelay,
  type RelaySeal,
} from '../../contracts/sdk/official'
import { checkReturnTo, RELAY_SCOPES, relayCallbackPath, scopesNotOffered } from './scopes'

/**
 * The sign-in relay (plan/phase-connect-relay.md R1, §2 security model, §3 wire contract). Installs
 * call it signed with their hub identity (the Contribute hub's `authenticate`: signature, replay,
 * revoked, rate limit). It signs a person in at Google / Microsoft with the makers' app, keeps the
 * token answer sealed for two minutes until the install that started it redeems it, and refreshes
 * access tokens pass-through. It stores no token beyond that handoff and logs install id,
 * provider, route and outcome only: never a token, a code, a verifier or a secret.
 */

export const STATE_TTL_MS = 10 * 60_000
export const HANDOFF_TTL_MS = 2 * 60_000

export type ConnectHubRequest = { method: string; path: string; headers: Headers; body: string }
export type ConnectHubReply = { status: number; body: Record<string, unknown> }

export type RelayLog = { installId: string | null; provider: OAuthProviderId | null; route: 'start' | 'callback' | 'redeem' | 'refresh' | 'offer'; outcome: string }

export type ConnectHubDeps = {
  store: ConnectHubStore
  /** The hub's signed-request check; throws a HubError (401/403/429) when it does not hold. */
  authenticate: (req: ConnectHubRequest) => Promise<{ installId: string }>
  /** Seals state verifiers and handoff payloads (TENANT_MASTER_KEY); a getter so a missing key fails at use. */
  seal: () => RelaySeal | Promise<RelaySeal>
  /** This instance's resolved client of a provider (Settings → Sign-in apps or env): the relay's own app. */
  settings: (provider: OAuthProviderId) => Promise<OAuthClientSettings>
  /** The host's OAuth protocol (provider endpoints, PKCE, token answers): the SDK's OAuthRelay. */
  oauth: OAuthRelay
  /** This instance's origin: the relay callback is `<origin>/api/hub/connect/<provider>/callback`. */
  origin: () => string
  fetch: OAuthFetch
  now: () => number
  /** Random ids (state + handoff); injected so specs pin them. */
  newId?: () => string
  log?: (entry: RelayLog) => void
}

export class ConnectHubError extends Error {
  constructor(
    readonly code: 'invalid' | 'scope_not_offered' | 'not_found' | 'grant_revoked' | 'not_offered' | 'upstream',
    message: string,
  ) {
    super(message)
    this.name = 'ConnectHubError'
  }
}

export const CONNECT_HUB_ERROR_STATUS: Record<ConnectHubError['code'], number> = {
  invalid: 400,
  scope_not_offered: 400,
  not_found: 404,
  grant_revoked: 409,
  /** The makers' app is not set up for this provider on the relay. */
  not_offered: 503,
  /** The provider refused (token endpoint, profile read). */
  upstream: 502,
}

const defaultLog = (e: RelayLog) => console.info('[connect-hub]', e)
const randomId = () => randomBytes(24).toString('base64url')
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

const provider = z.enum(OAUTH_PROVIDERS)
const startInput = z.object({ provider, scopes: z.array(z.string().min(1).max(200)).min(1).max(20), returnTo: z.string().min(1).max(2000) }).strict()
const redeemInput = z.object({ handoff: z.string().min(1).max(200) }).strict()
const refreshInput = z
  .object({
    provider,
    refreshToken: z.string().min(1).max(4000),
    // Not in §3's table: optional; absent → no scope parameter, the provider refreshes what was granted.
    scopes: z.array(z.string().min(1).max(200)).max(20).optional(),
  })
  .strict()

function strict<T>(schema: z.ZodType<T>, body: string): T {
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    throw new ConnectHubError('invalid', 'expected a JSON body')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ConnectHubError('invalid', `invalid body: ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'does not match'}`)
  }
  return parsed.data
}

async function relayClient(deps: ConnectHubDeps, p: OAuthProviderId): Promise<OAuthClient> {
  const s = await deps.settings(p)
  if (!s.configured) throw new ConnectHubError('not_offered', `${deps.oauth.label(p)} sign-in is not offered by this relay right now`)
  return deps.oauth.client(p, s)
}

function requireOffered(deps: ConnectHubDeps, p: OAuthProviderId, scopes: readonly string[]): void {
  const missing = scopesNotOffered(p, scopes)
  if (missing.length > 0) throw new ConnectHubError('scope_not_offered', `${deps.oauth.label(p)} scopes not offered by the relay: ${missing.join(', ')}`)
}

/** A relay refusal or the host's OAuth failure, as code + message; null for any other error. */
function knownFailure(deps: ConnectHubDeps, err: unknown): { code: string; message: string; status: number } | null {
  if (err instanceof ConnectHubError) return { code: err.code, message: err.message, status: CONNECT_HUB_ERROR_STATUS[err.code] }
  const oauth = deps.oauth.oauthError(err)
  return oauth ? { ...oauth, status: 502 } : null
}

const callbackUri = (deps: ConnectHubDeps, p: OAuthProviderId) => `${deps.origin()}${relayCallbackPath(p)}`

/** Counts and logs one signed route; a failure is counted, logged with its code, and rethrown. */
async function tracked(
  deps: ConnectHubDeps,
  route: RelayLog['route'],
  kind: CountKind | null,
  req: ConnectHubRequest,
  run: (installId: string, setProvider: (p: OAuthProviderId) => void) => Promise<ConnectHubReply>,
): Promise<ConnectHubReply> {
  const log = deps.log ?? defaultLog
  let installId: string | null = null
  let p: OAuthProviderId | null = null
  try {
    installId = (await deps.authenticate(req)).installId
    const out = await run(installId, (v) => (p = v))
    if (kind) await deps.store.count(dayOf(deps.now()), kind)
    log({ installId, provider: p, route, outcome: 'ok' })
    return out
  } catch (err) {
    const code = knownFailure(deps, err)?.code ?? (err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'error')
    log({ installId, provider: p, route, outcome: code })
    await deps.store.count(dayOf(deps.now()), 'failure')
    throw err
  }
}

/** POST /api/hub/connect/start → { authorizationUrl, expiresAt }. */
export function start(deps: ConnectHubDeps, req: ConnectHubRequest): Promise<ConnectHubReply> {
  return tracked(deps, 'start', 'start', req, async (installId, setProvider) => {
    const input = strict(startInput, req.body)
    setProvider(input.provider)
    requireOffered(deps, input.provider, input.scopes)
    const back = checkReturnTo(input.provider, input.returnTo)
    if (!back.ok) throw new ConnectHubError('invalid', back.reason)
    const cfg = await relayClient(deps, input.provider)
    // The identity scopes give the account's address and a refresh token; all are on the allowlist.
    const scopes = [...new Set([...deps.oauth.identityScopes(input.provider), ...input.scopes])]
    requireOffered(deps, input.provider, scopes)
    const id = deps.newId ? deps.newId() : deps.oauth.newState()
    const pkce = deps.oauth.newPkce()
    const expiresAt = new Date(deps.now() + STATE_TTL_MS)
    await deps.store.insertState({
      id,
      installId,
      provider: input.provider,
      scopes,
      returnTo: back.url.href,
      verifierSealed: (await deps.seal()).seal(pkce.verifier, 'state_verifier', id, installId),
      expiresAt,
    })
    const url = deps.oauth.authorizationUrl(cfg, { redirectUri: callbackUri(deps, input.provider), scopes, state: id, challenge: pkce.challenge })
    return { status: 200, body: { authorizationUrl: url, expiresAt: expiresAt.toISOString() } }
  })
}

export type CallbackResult = { kind: 'redirect'; location: string } | { kind: 'error'; status: number; message: string }

/** The token answer sealed in a handoff row (the redeem answer, as is). */
type HandoffPayload = { provider: OAuthProviderId; accessToken: string; refreshToken: string; expiresAt: string; scopes: string[]; account: string | null }

/**
 * GET /api/hub/connect/<provider>/callback?code&state (the person's browser, from the provider):
 * exchange the code, seal the answer into a handoff, send the browser to `returnTo?handoff=<id>`.
 * An unknown / expired state or a provider error → a plain error page, nothing stored.
 */
export async function callback(deps: ConnectHubDeps, rawProvider: string, url: URL): Promise<CallbackResult> {
  const log = deps.log ?? defaultLog
  const parsed = provider.safeParse(rawProvider)
  if (!parsed.success) return { kind: 'error', status: 404, message: 'Unknown sign-in provider.' }
  const p = parsed.data
  const fail = async (installId: string | null, status: number, outcome: string, message: string): Promise<CallbackResult> => {
    log({ installId, provider: p, route: 'callback', outcome })
    await deps.store.count(dayOf(deps.now()), 'failure')
    return { kind: 'error', status, message }
  }
  const stateId = url.searchParams.get('state')
  const state = stateId ? await deps.store.takeState(stateId) : null
  const stale = 'This sign-in link is no longer valid. Start Connect again from your eigenEnterprise.'
  if (!state) return fail(null, 400, 'unknown_state', stale)
  if (state.provider !== p) return fail(state.installId, 400, 'provider_mismatch', stale)
  if (state.expiresAt.getTime() <= deps.now()) return fail(state.installId, 400, 'expired_state', stale)
  const providerError = url.searchParams.get('error')
  if (providerError) return fail(state.installId, 400, 'provider_error', `${deps.oauth.label(p)} did not complete the sign-in (${providerError.slice(0, 100)}). Start Connect again from your eigenEnterprise.`)
  const code = url.searchParams.get('code')
  if (!code) return fail(state.installId, 400, 'no_code', `${deps.oauth.label(p)} sent no sign-in code. Start Connect again from your eigenEnterprise.`)
  try {
    const cfg = await relayClient(deps, p)
    const seal = await deps.seal()
    const verifier = seal.open(state.verifierSealed, 'state_verifier', state.id, state.installId)
    const now = new Date(deps.now())
    const tokens = await deps.oauth.exchangeCode(cfg, { code, verifier, redirectUri: callbackUri(deps, p), scopes: state.scopes }, deps.fetch, now)
    const account = await deps.oauth.accountEmail(p, tokens, deps.fetch)
    const id = deps.newId ? deps.newId() : randomId()
    const payload: HandoffPayload = {
      provider: p,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt.toISOString(),
      scopes: state.scopes,
      account,
    }
    await deps.store.insertHandoff({
      id,
      installId: state.installId,
      provider: p,
      payloadSealed: seal.seal(JSON.stringify(payload), 'handoff_payload', id, state.installId),
      expiresAt: new Date(deps.now() + HANDOFF_TTL_MS),
    })
    const back = new URL(state.returnTo)
    back.searchParams.set('handoff', id)
    log({ installId: state.installId, provider: p, route: 'callback', outcome: 'ok' })
    return { kind: 'redirect', location: back.href }
  } catch (err) {
    const known = knownFailure(deps, err)
    if (known) return fail(state.installId, known.status, known.code, `${known.message}. Start Connect again from your eigenEnterprise.`)
    log({ installId: state.installId, provider: p, route: 'callback', outcome: 'error' })
    await deps.store.count(dayOf(deps.now()), 'failure')
    throw err
  }
}

/** POST /api/hub/connect/redeem { handoff } → the token answer; single use, only for the install that started it. */
export function redeem(deps: ConnectHubDeps, req: ConnectHubRequest): Promise<ConnectHubReply> {
  return tracked(deps, 'redeem', 'redeem', req, async (installId, setProvider) => {
    const input = strict(redeemInput, req.body)
    const row = await deps.store.takeHandoff(input.handoff, installId, new Date(deps.now()))
    if (!row) throw new ConnectHubError('not_found', 'no such handoff for this install (unknown, already redeemed, or expired)')
    setProvider(row.provider)
    const payload = JSON.parse((await deps.seal()).open(row.payloadSealed, 'handoff_payload', row.id, row.installId)) as HandoffPayload
    return { status: 200, body: { ...payload } }
  })
}

/** POST /api/hub/connect/refresh { provider, refreshToken } → { accessToken, expiresAt, refreshToken? }; stateless. */
export function refresh(deps: ConnectHubDeps, req: ConnectHubRequest): Promise<ConnectHubReply> {
  return tracked(deps, 'refresh', 'refresh', req, async (_installId, setProvider) => {
    const input = strict(refreshInput, req.body)
    setProvider(input.provider)
    if (input.scopes) requireOffered(deps, input.provider, input.scopes)
    const cfg = await relayClient(deps, input.provider)
    const out = await deps.oauth.refreshGrant(cfg, input.refreshToken, input.scopes ?? null, deps.fetch, new Date(deps.now()))
    if (out.kind === 'revoked') throw new ConnectHubError('grant_revoked', `${deps.oauth.label(input.provider)} no longer accepts this connection: connect again`)
    if (out.kind === 'refused') throw new ConnectHubError('upstream', out.message)
    const body: Record<string, unknown> = { accessToken: out.tokens.accessToken, expiresAt: out.tokens.expiresAt.toISOString() }
    // Microsoft rotates refresh tokens: the new one goes back to the install (the relay keeps none).
    if (out.tokens.refreshToken) body.refreshToken = out.tokens.refreshToken
    return { status: 200, body }
  })
}

/** What the relay can sign in for right now: configured providers × the allowlist. */
async function offered(deps: ConnectHubDeps): Promise<Array<{ provider: OAuthProviderId; configured: boolean; scopes: string[] }>> {
  return Promise.all(OAUTH_PROVIDERS.map(async (p) => ({ provider: p, configured: (await deps.settings(p)).configured, scopes: [...RELAY_SCOPES[p]] })))
}

/** GET /api/hub/connect/offer → { providers: [{ provider, scopes }] }. */
export function offer(deps: ConnectHubDeps, req: ConnectHubRequest): Promise<ConnectHubReply> {
  return tracked(deps, 'offer', null, req, async () => {
    const all = await offered(deps)
    return { status: 200, body: { providers: all.filter((o) => o.configured).map(({ provider: p, scopes }) => ({ provider: p, scopes })) } }
  })
}

/** The module tick: expired states and handoffs go. */
export async function sweep(deps: Pick<ConnectHubDeps, 'store' | 'now'>): Promise<{ states: number; handoffs: number }> {
  return deps.store.sweep(new Date(deps.now()))
}

export type ConnectHubStatus = {
  active: boolean
  origin: string
  providers: Array<{ provider: OAuthProviderId; configured: boolean; scopes: string[]; redirectUris: string[] }>
  today: { starts: number; redeems: number; refreshes: number; failures: number }
}

/** connect_hub.status: what the relay offers, the redirect URIs to register on the makers' app, today's counts. No tokens. */
export async function status(deps: Pick<ConnectHubDeps, 'store' | 'settings' | 'origin' | 'now'>, active: boolean): Promise<ConnectHubStatus> {
  const origin = deps.origin()
  const providers = await Promise.all(
    OAUTH_PROVIDERS.map(async (p) => ({
      provider: p,
      configured: (await deps.settings(p)).configured,
      scopes: [...RELAY_SCOPES[p]],
      redirectUris: [`${origin}${relayCallbackPath(p)}`],
    })),
  )
  const c = await deps.store.counts(dayOf(deps.now()))
  return { active, origin, providers, today: { starts: c.start, redeems: c.redeem, refreshes: c.refresh, failures: c.failure } }
}
