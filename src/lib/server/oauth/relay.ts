import { z } from 'zod'
import { OAuthError } from './errors'
import { OAUTH_PROVIDERS, PROVIDER_LABEL, type OAuthProviderId } from './providers'

/**
 * The instance's client of the makers' sign-in relay (plan/phase-connect-relay.md §3, §4): when a
 * company has no Google / Microsoft app of its own, the relay at CONNECT_RELAY_URL runs the
 * provider sign-in with the makers' app and hands the tokens to this install. Every call is signed
 * with the install's one identity (port contribute.install-identity); tokens are handed to the
 * caller and never logged or put into an error message.
 */

export const RELAY_PATHS = {
  start: '/api/hub/connect/start',
  redeem: '/api/hub/connect/redeem',
  refresh: '/api/hub/connect/refresh',
  offer: '/api/hub/connect/offer',
} as const

/** A successful /offer is reused this long (page loads and sign-ins ask often; the offer changes rarely). Failures are never cached. */
export const OFFER_TTL_MS = 5 * 60_000

export type RelayRequest = { method: 'GET' | 'POST'; path: string; body: string }
export type RelayResponse = { status: number; text: string }

/** The install's signed line to the relay (live: the Contribute install identity + fetch; specs: a fake). */
export type RelayIdentity = {
  /** Registers the install with the hub when needed; null when ready, else why not. */
  ready(): Promise<string | null>
  /** One signed request to the hub; throws when there is no answer. */
  send(req: RelayRequest): Promise<RelayResponse>
  /** The hub answered 401: it does not know this install (any more); register again next time. */
  unauthorized(): Promise<void>
}

export type RelayOffer = Array<{ provider: OAuthProviderId; scopes: string[] }>
export type RelayAvailability = { ok: true } | { ok: false; reason: string }
export type RelayTokens = { provider: OAuthProviderId; accessToken: string; refreshToken: string; expiresAt: Date; scopes: string[]; account: string | null }
export type RelayRefresh = { accessToken: string; expiresAt: Date; refreshToken: string | null }

export type RelayClient = {
  /** Whether the relay can sign in for `provider` with every one of `scopes` right now, or why not. */
  availability(provider: OAuthProviderId, scopes: readonly string[]): Promise<RelayAvailability>
  offer(): Promise<{ ok: true; providers: RelayOffer } | { ok: false; reason: string }>
  start(input: { provider: OAuthProviderId; scopes: readonly string[]; returnTo: string }): Promise<{ authorizationUrl: string; expiresAt: Date }>
  redeem(handoff: string): Promise<RelayTokens>
  refresh(provider: OAuthProviderId, refreshToken: string): Promise<RelayRefresh>
}

export type SignInWay =
  | { via: 'own'; relayReason: null; relayDetail: null }
  | { via: 'relay'; relayReason: null; relayDetail: null }
  /** relayReason: the sentence people see; relayDetail: the technical why (logs, agent reports). */
  | { via: null; relayReason: string; relayDetail: string }

/**
 * On a hosted instance (managed by eigenEnterprise Cloud, which runs the relay) nobody sets env vars
 * or pastes apps, so when the relay is not usable people only learn that it is not reachable right
 * now; the technical why stays in relayDetail (logs and agent reports).
 */
export const HOSTED_RELAY_UNAVAILABLE = 'eigenEnterprise’s sign-in isn’t reachable right now. Try again later.'

/**
 * Which way a provider's sign-ins go (plan/phase-connect-relay.md §4): the company's own app when it
 * is set up; else the relay when a hub is configured, the install registered and the relay offers
 * every needed scope; else none, with why. A conflicting own app is not bypassed by the relay: the
 * admin meant to use their own app, so the conflict is the reason.
 */
export async function signInWay(
  own: { configured: boolean; conflict: string | null },
  relay: RelayClient | null,
  provider: OAuthProviderId,
  scopes: readonly string[],
  opts: { hosted: boolean },
): Promise<SignInWay> {
  if (own.configured) return { via: 'own', relayReason: null, relayDetail: null }
  const none = (detail: string): SignInWay => ({ via: null, relayReason: opts.hosted ? HOSTED_RELAY_UNAVAILABLE : detail, relayDetail: detail })
  if (own.conflict) return none(own.conflict)
  if (!relay) return none(RELAY_NOT_CONFIGURED)
  const a = await relay.availability(provider, scopes)
  return a.ok ? { via: 'relay', relayReason: null, relayDetail: null } : none(a.reason)
}

export const RELAY_NOT_CONFIGURED = 'No sign-in relay is configured on this server (CONNECT_RELAY_URL is not set), so eigenEnterprise’s sign-in is not available.'

const when = z.union([z.string().min(1), z.number()]).transform((v, ctx) => {
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) {
    ctx.addIssue({ code: 'custom', message: 'not a time' })
    return z.NEVER
  }
  return d
})
const providerSchema = z.enum(OAUTH_PROVIDERS)
const startAnswer = z.object({ authorizationUrl: z.string().url(), expiresAt: when })
const redeemAnswer = z.object({
  provider: providerSchema,
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: when,
  scopes: z.array(z.string()),
  account: z.string().nullable(),
})
const refreshAnswer = z.object({ accessToken: z.string().min(1), expiresAt: when, refreshToken: z.string().min(1).nullish() })
const offerAnswer = z.object({ providers: z.array(z.object({ provider: z.string(), scopes: z.array(z.string()) })) })

/**
 * The relay's error answer as Cloud sends it (eigenEnterprise-cloud connect-relay.ts errorReply):
 * `{ "error": "<sentence>", "code": "<code>" }`. The code decides; the sentence is only shown.
 * A non-JSON body (a proxy's error page) has no code.
 */
function relayError(text: string): { code: string | null; words: string } {
  try {
    const d = JSON.parse(text) as Record<string, unknown>
    return { code: typeof d?.code === 'string' ? d.code : null, words: typeof d?.error === 'string' ? d.error.trim().slice(0, 300) : text.trim().slice(0, 300) }
  } catch {
    return { code: null, words: text.trim().slice(0, 300) }
  }
}

export function createRelayClient(identity: RelayIdentity, opts: { now?: () => Date; offerTtlMs?: number } = {}): RelayClient {
  const now = () => (opts.now ? opts.now() : new Date())
  const ttl = opts.offerTtlMs ?? OFFER_TTL_MS
  let cached: { providers: RelayOffer; until: number } | null = null

  async function call(what: string, req: RelayRequest): Promise<RelayResponse> {
    let res: RelayResponse
    try {
      res = await identity.send(req)
    } catch (err) {
      throw new OAuthError('upstream', `The makers’ sign-in relay could not be reached (${what}): ${err instanceof Error ? err.message : String(err)}`.slice(0, 400), { cause: err })
    }
    if (res.status === 401) {
      await identity.unauthorized()
      throw new OAuthError('upstream', `The makers’ sign-in relay does not know this install (${what}, HTTP 401): it registers again on the next try.`)
    }
    const e = res.status >= 400 ? relayError(res.text) : null
    if (res.status === 403 && e?.code === 'forbidden') throw new OAuthError('forbidden', `The makers’ sign-in relay refused this install (${what}): ${e.words}`)
    // Redeem: the handoff is unknown, already used, or older than its two minutes.
    if (res.status === 404 && e?.code === 'not_found') throw new OAuthError('invalid', `This sign-in took too long or was finished already (${what}): start connecting again.`)
    if (res.status === 404) throw new OAuthError('unavailable', `The makers’ hub has no sign-in relay switched on (${what}, HTTP 404).`)
    // The relay's app for this provider is switched off right now.
    if (res.status === 503 && e?.code === 'not_offered') throw new OAuthError('unavailable', `The makers’ sign-in relay does not offer this sign-in right now (${what}): ${e.words}`)
    return res
  }

  function parsed<T>(what: string, res: RelayResponse, schema: z.ZodType<T>): T {
    if (res.status < 200 || res.status >= 300) {
      const { words } = relayError(res.text)
      throw new OAuthError('upstream', `The makers’ sign-in relay refused ${what} (HTTP ${res.status}${words ? `: ${words}` : ''})`)
    }
    let data: unknown
    try {
      data = JSON.parse(res.text)
    } catch {
      throw new OAuthError('upstream', `The makers’ sign-in relay answered ${what} with no JSON (HTTP ${res.status})`)
    }
    const out = schema.safeParse(data)
    // Only the shape problem, never the answer (it can carry tokens).
    if (!out.success) throw new OAuthError('upstream', `The makers’ sign-in relay answered ${what} in an unexpected shape: ${out.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`)
    return out.data
  }

  async function offer(): Promise<{ ok: true; providers: RelayOffer } | { ok: false; reason: string }> {
    const at = now().getTime()
    if (cached && cached.until > at) return { ok: true, providers: cached.providers }
    const notReady = await identity.ready()
    if (notReady) return { ok: false, reason: `This install is not registered with the makers’ hub: ${notReady}` }
    try {
      const res = await call('the offer', { method: 'GET', path: RELAY_PATHS.offer, body: '' })
      const data = parsed('the offer', res, offerAnswer)
      // Providers this instance does not know are not offered to it.
      const providers = data.providers.flatMap((p) => (providerSchema.safeParse(p.provider).success ? [{ provider: p.provider as OAuthProviderId, scopes: [...p.scopes] }] : []))
      cached = { providers, until: at + ttl }
      return { ok: true, providers }
    } catch (err) {
      if (err instanceof OAuthError) return { ok: false, reason: err.message }
      throw err
    }
  }

  return {
    offer,
    async availability(provider, scopes) {
      const o = await offer()
      if (!o.ok) return o
      const entry = o.providers.find((p) => p.provider === provider)
      if (!entry) return { ok: false, reason: `The makers’ sign-in relay does not offer ${PROVIDER_LABEL[provider]} sign-in.` }
      const missing = scopes.filter((s) => !entry.scopes.includes(s))
      if (missing.length) return { ok: false, reason: `The makers’ sign-in relay does not offer ${missing.join(', ')} for ${PROVIDER_LABEL[provider]}.` }
      return { ok: true }
    },
    async start(input) {
      const res = await call('the sign-in start', { method: 'POST', path: RELAY_PATHS.start, body: JSON.stringify({ provider: input.provider, scopes: [...input.scopes], returnTo: input.returnTo }) })
      return parsed('the sign-in start', res, startAnswer)
    },
    async redeem(handoff) {
      const res = await call('the sign-in handoff', { method: 'POST', path: RELAY_PATHS.redeem, body: JSON.stringify({ handoff }) })
      return parsed('the sign-in handoff', res, redeemAnswer)
    },
    async refresh(provider, refreshToken) {
      const res = await call('the token refresh', { method: 'POST', path: RELAY_PATHS.refresh, body: JSON.stringify({ provider, refreshToken }) })
      if (res.status === 409 && relayError(res.text).code === 'grant_revoked') {
        throw new OAuthError('upstream', `${PROVIDER_LABEL[provider]} token refresh failed (grant_revoked): the account’s access was withdrawn, connect it again.`)
      }
      const t = parsed('the token refresh', res, refreshAnswer)
      return { accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: t.refreshToken ?? null }
    },
  }
}
