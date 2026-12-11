import type { OAuthApps } from './apps'
import type { GrantSeal } from './seal'
import type { RelayClient } from './relay'
import type { GrantRow, GrantVia, OAuthStore } from './store'
import { randomUUID } from 'node:crypto'
import { OAuthError } from './errors'
import { accountEmail, authorizationUrl, exchangeCode, newPkce, newState, refreshAccess, scopesNotGranted, type Fetch } from './protocol'
import { MODULE_SCOPES } from './module-uses'
import {
  OAUTH_PROVIDERS,
  PROVIDER_LABEL,
  clientConfig,
  genericCallbackPath,
  identityScopes,
  notSetUpMessage,
  parseProvider,
  relayCallbackPath,
  resolveClientSettings,
  type Env,
  type OAuthProviderId,
} from './providers'
import { HOSTED_RELAY_UNAVAILABLE, signInWay } from './relay'

/**
 * The host OAuth service (plan/phase-seo-modules.md S5): every module connects accounts through it.
 *
 * A module declares the providers and scopes it needs (`client(moduleId, declaration)`); the host
 * runs the sign-in (authorization code + PKCE), takes the provider's answer on one generic callback
 * (`/api/oauth/<provider>/callback`, or a URL the module must keep), stores the tokens sealed per
 * grant, refreshes them, and hands the module an access token on request. A grant belongs to one
 * module, one owner (a member id the module chooses) and one provider: a module never reaches another
 * module's grants. Tokens never leave this file unsealed except as the access token a module asks for.
 */

export const STATE_TTL_MS = 10 * 60_000
/** An access token is refreshed this long before it expires. */
const EXPIRY_SLACK_MS = 60_000

export type OAuthProviderDeclaration = {
  /** The module's scopes; the host adds the identity scopes (address + refresh token). */
  scopes: readonly string[]
  /**
   * The callback URL path this module's sign-ins use for that provider, when it must keep one it
   * had before the host service (it is registered at the provider). Default: the generic callback.
   */
  callbackPath?: string
}

export type OAuthDeclaration = {
  providers: Partial<Record<OAuthProviderId, OAuthProviderDeclaration>>
  /** Called after a sign-in stored the grant, before the person is sent back (a failure is shown to them). */
  onConnected?: (grant: OAuthGrant) => Promise<void>
}

/** What a module sees of a grant: never a token. */
export type OAuthGrant = {
  id: string
  moduleId: string
  ownerId: string
  provider: OAuthProviderId
  scopes: string[]
  accountEmail: string | null
  createdAt: Date
  updatedAt: Date
}

export type OAuthProviderStatus = {
  provider: OAuthProviderId
  label: string
  /** Whether people can connect now: the company's own app is set up, or the makers' relay offers it (via). */
  configured: boolean
  /** The own app's server env names still unset. */
  missing: string[]
  usesFormerNames: boolean
  conflict: string | null
  /** Where the client comes from: Settings → Sign-in apps or the server env (null: not set up, or conflicting). */
  source: 'settings' | 'server' | null
  /** How a sign-in goes now: own app, the makers' relay, or null (not available; relayReason says why). */
  via: GrantVia | null
  relayReason: string | null
}

export type ImportGrantInput = {
  /** The id the module used for this access (kept, so the module's rows still line up). */
  id: string
  ownerId: string
  provider: OAuthProviderId
  scopes: string[]
  accountEmail: string | null
  refreshToken: string
  accessToken: string | null
  accessExpiresAt: Date | null
  createdAt: Date
}

/** One module's handle on the host OAuth service. */
export type OAuthClient = {
  readonly moduleId: string
  /** Per declared provider: whether the company's OAuth client is set up, and what it still needs. */
  providers(): Promise<OAuthProviderStatus[]>
  /** Starts a sign-in for `ownerId`: the URL they open (valid ten minutes). `returnTo` is a path on this site. */
  start(input: { ownerId: string; provider: unknown; returnTo: string }): Promise<{ provider: OAuthProviderId; authorizationUrl: string; expiresAt: Date }>
  grant(ownerId: string, provider: OAuthProviderId): Promise<OAuthGrant | null>
  /** A valid access token for the owner's grant (refreshed and re-sealed when due); not_found without one. */
  accessToken(ownerId: string, provider: OAuthProviderId): Promise<string>
  /** Deletes the stored tokens; false when there were none. */
  disconnect(ownerId: string, provider: OAuthProviderId): Promise<boolean>
  /** Moves access a module stored itself before S5 into the host; never overwrites an existing grant. */
  importGrant(input: ImportGrantInput): Promise<'imported' | 'exists'>
}

export type HostOAuth = {
  /** Declares (or, on a module swap, re-declares) what a module needs; returns its client. */
  client(moduleId: string, declaration: OAuthDeclaration): OAuthClient
  /** The provider's answer on a callback URL: stores the grant, tells the module, says where to send the person. */
  completeCallback(input: {
    provider: unknown
    state: unknown
    code: unknown
    /** Who is signed in in this browser (null: nobody); must be the owner when someone is. */
    signedInAs: string | null
    error?: string | null
    errorDescription?: string | null
  }): Promise<{ returnTo: string; grant: OAuthGrant }>
  /** The relay's handoff on `/api/oauth/<provider>/relay?s=<state>&handoff=<id>`: redeems it (signed), stores the grant via relay. */
  completeRelay(input: { provider: unknown; state: unknown; handoff: unknown; signedInAs: string | null }): Promise<{ returnTo: string; grant: OAuthGrant }>
}

export type HostOAuthDeps = {
  store: OAuthStore
  seal: GrantSeal
  fetch: Fetch
  env: Env
  /** The apps admins stored in Settings → Sign-in apps (the second source next to env). */
  apps: OAuthApps
  /** The console origin the callback URLs are built on. */
  origin: string
  /** Whether a module is switched on (a switched-off module's sign-in does not finish). */
  isActive: (moduleId: string) => Promise<boolean>
  /** The makers' sign-in relay at CONNECT_RELAY_URL (null: no relay configured). */
  relay: RelayClient | null
  /**
   * A hosted instance (managed by eigenEnterprise Cloud, `isHosted()` in $lib/server/hosted): sign-ins
   * go through Cloud's relay, and nothing tells people to set env vars or open Settings → Sign-in apps
   * (that page is not there). Omitted = self-hosted.
   */
  hosted?: boolean
  now?: () => Date
  newId?: () => string
}

const toGrant = (r: GrantRow): OAuthGrant => ({
  id: r.id,
  moduleId: r.moduleId,
  ownerId: r.ownerId,
  provider: r.provider,
  scopes: [...r.scopes],
  accountEmail: r.accountEmail,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

function checkDeclaration(moduleId: string, d: OAuthDeclaration): void {
  if (!moduleId.trim()) throw new Error('oauth: a client needs its module id')
  const entries = Object.entries(d.providers) as Array<[string, OAuthProviderDeclaration | undefined]>
  if (entries.filter(([, v]) => v).length === 0) throw new Error(`oauth: module ${moduleId} declares no provider`)
  for (const [p, v] of entries) {
    if (!v) continue
    parseProvider(p)
    if (!Array.isArray(v.scopes) || v.scopes.some((s) => typeof s !== 'string' || !s.trim() || /\s/.test(s)))
      throw new Error(`oauth: module ${moduleId} declares invalid scopes for ${p}`)
    if (v.callbackPath !== undefined && !/^\/api\/[A-Za-z0-9/_\-[\]]+$/.test(v.callbackPath))
      throw new Error(`oauth: module ${moduleId}'s callbackPath for ${p} must be a path under /api/, got ${JSON.stringify(v.callbackPath)}`)
  }
}

function checkReturnTo(returnTo: string): void {
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/') || returnTo.startsWith('//') || returnTo.includes('\\'))
    throw new OAuthError('invalid', `returnTo must be a path on this site (starting with one /), got ${JSON.stringify(returnTo)}`)
}

/**
 * A sign-in that came back without a scope the module declared fails here, before a grant is kept:
 * Google's consent screen lets a person untick a permission, and a grant without it would only fail
 * later at the API ("insufficient authentication scopes"). Says which features miss out, by name.
 */
function requireGranted(provider: OAuthProviderId, needed: readonly string[], granted: readonly string[] | null): void {
  const missing = scopesNotGranted(needed, granted)
  if (missing.length === 0) return
  const label = PROVIDER_LABEL[provider]
  const named = [...new Set(missing.map((s) => MODULE_SCOPES[provider].find((u) => u.scope === s)?.usedBy ?? s))]
  throw new OAuthError(
    'invalid',
    `${label} did not allow access to ${named.join(' and ')}: on the ${label} screen a permission was left unticked. Start connecting again and tick every box.`,
  )
}

export function createHostOAuth(depsOf: () => Promise<HostOAuthDeps>): HostOAuth {
  const declarations = new Map<string, OAuthDeclaration>()
  const nowOf = (d: HostOAuthDeps) => (d.now ? d.now() : new Date())
  const idOf = (d: HostOAuthDeps) => (d.newId ? d.newId() : randomUUID())

  const settingsOf = async (d: HostOAuthDeps, provider: OAuthProviderId) => resolveClientSettings(provider, d.env, await d.apps.read(provider))
  const configOf = async (d: HostOAuthDeps, provider: OAuthProviderId) => clientConfig(provider, await settingsOf(d, provider))

  function declared(moduleId: string, provider: OAuthProviderId): OAuthProviderDeclaration {
    const decl = declarations.get(moduleId)?.providers[provider]
    if (!decl) throw new OAuthError('invalid', `Module ${moduleId} did not declare ${provider} sign-in`)
    return decl
  }

  function relayOf(d: HostOAuthDeps, provider: OAuthProviderId): RelayClient {
    if (!d.relay && d.hosted)
      throw new OAuthError('upstream', HOSTED_RELAY_UNAVAILABLE, { cause: new Error(`hosted instance without CONNECT_RELAY_URL: the ${PROVIDER_LABEL[provider]} sign-in relay is not configured`) })
    if (!d.relay) throw new OAuthError('not_configured', `This ${PROVIDER_LABEL[provider]} account was connected through eigenEnterprise’s sign-in, but no sign-in relay is configured on this server (CONNECT_RELAY_URL) any more: set it again, or connect the account again with your own app.`)
    return d.relay
  }

  const scopesOf = (provider: OAuthProviderId, decl: OAuthProviderDeclaration) => [...new Set([...identityScopes(provider), ...decl.scopes])]

  async function wayOf(d: HostOAuthDeps, provider: OAuthProviderId, decl: OAuthProviderDeclaration) {
    return signInWay(await settingsOf(d, provider), d.relay, provider, scopesOf(provider, decl), { hosted: Boolean(d.hosted) })
  }

  async function accessToken(moduleId: string, ownerId: string, provider: OAuthProviderId): Promise<string> {
    const d = await depsOf()
    const g = await d.store.grant(moduleId, ownerId, provider)
    if (!g) throw new OAuthError('not_found', `No ${PROVIDER_LABEL[provider]} account is connected for this (${moduleId}).`)
    const at = nowOf(d)
    if (g.accessTokenSealed && g.accessExpiresAt && g.accessExpiresAt.getTime() - EXPIRY_SLACK_MS > at.getTime()) {
      return d.seal.open(g.accessTokenSealed, g.id, 'access')
    }
    const refresh = d.seal.open(g.refreshTokenSealed, g.id, 'refresh')
    // Refresh goes the way the grant came, never the other (switching ways means connecting again).
    const t = g.via === 'relay' ? await relayOf(d, provider).refresh(provider, refresh) : await refreshAccess(await configOf(d, provider), refresh, g.scopes, d.fetch, at)
    await d.store.updateGrantTokens(g.id, {
      accessTokenSealed: d.seal.seal(t.accessToken, g.id, 'access'),
      accessExpiresAt: t.expiresAt,
      ...(t.refreshToken ? { refreshTokenSealed: d.seal.seal(t.refreshToken, g.id, 'refresh') } : {}),
      updatedAt: at,
    })
    return t.accessToken
  }

  return {
    client(moduleId, declaration) {
      checkDeclaration(moduleId, declaration)
      declarations.set(moduleId, declaration)
      const providersOf = () => OAUTH_PROVIDERS.filter((p) => declaration.providers[p])
      return {
        moduleId,
        async providers() {
          const d = await depsOf()
          return Promise.all(
            providersOf().map(async (p) => {
              const s = await settingsOf(d, p)
              const way = await signInWay(s, d.relay, p, scopesOf(p, declaration.providers[p]!), { hosted: Boolean(d.hosted) })
              if (way.via === null && d.hosted) console.warn(`[oauth] ${p} sign-in is not available on this hosted instance: ${way.relayDetail}`)
              return {
                provider: p,
                label: PROVIDER_LABEL[p],
                // "Can people connect": the own app or the relay (modules gate their Connect button on it).
                configured: way.via !== null,
                // Env names to set mean nothing on a hosted instance (nobody sets them there).
                missing: d.hosted ? [] : s.missing,
                usesFormerNames: s.usesFormerNames,
                conflict: s.conflict,
                source: s.source,
                via: way.via,
                relayReason: way.relayReason,
              }
            }),
          )
        },
        async start(input) {
          const provider = parseProvider(input.provider)
          const decl = declared(moduleId, provider)
          checkReturnTo(input.returnTo)
          if (!input.ownerId) throw new OAuthError('invalid', 'A sign-in needs the person it is for')
          const d = await depsOf()
          if (!d.origin.trim()) throw new Error('oauth: the console origin (ORIGIN) is not set, so there is no callback URL')
          const scopes = scopesOf(provider, decl)
          const way = await wayOf(d, provider, decl)
          if (way.via === 'relay') {
            // The instance keeps its own state (owner, module, returnTo); the relay sends the person
            // back to /api/oauth/<provider>/relay?s=<state>&handoff=<id>, which finds it.
            const state = newState()
            const back = new URL(relayCallbackPath(provider), d.origin)
            back.searchParams.set('s', state)
            const relay = relayOf(d, provider)
            const out = await relay.start({ provider, scopes, returnTo: back.href })
            const expiresAt = new Date(Math.min(out.expiresAt.getTime(), nowOf(d).getTime() + STATE_TTL_MS))
            await d.store.putState({ state, moduleId, ownerId: input.ownerId, provider, scopes, codeVerifier: '', redirectUri: back.href, returnTo: input.returnTo, expiresAt, via: 'relay' })
            return { provider, authorizationUrl: out.authorizationUrl, expiresAt }
          }
          const s = await settingsOf(d, provider)
          if (way.via === null && d.hosted) {
            // Hosted: Cloud's relay is the way; when it can't be used, say so plainly (the why goes to the agent report).
            throw new OAuthError('upstream', HOSTED_RELAY_UNAVAILABLE, { cause: new Error(way.relayDetail) })
          }
          if (way.via === null && d.relay && !s.conflict) {
            // Neither the own app nor the relay (a hub is configured): say what to set, and why the relay can't.
            throw new OAuthError('not_configured', `${notSetUpMessage(provider)} eigenEnterprise’s sign-in is not available either: ${way.relayReason}`)
          }
          // Own app (or none and no hub: clientConfig names what is missing or conflicting, as before the relay).
          const cfg = clientConfig(provider, s)
          const redirectUri = new URL(decl.callbackPath ?? genericCallbackPath(provider), d.origin).href
          const { verifier, challenge } = newPkce()
          const state = newState()
          const expiresAt = new Date(nowOf(d).getTime() + STATE_TTL_MS)
          await d.store.putState({ state, moduleId, ownerId: input.ownerId, provider, scopes, codeVerifier: verifier, redirectUri, returnTo: input.returnTo, expiresAt, via: 'own' })
          return { provider, authorizationUrl: authorizationUrl(cfg, { redirectUri, scopes, state, challenge }), expiresAt }
        },
        async grant(ownerId, provider) {
          const d = await depsOf()
          const g = await d.store.grant(moduleId, ownerId, provider)
          return g ? toGrant(g) : null
        },
        accessToken: (ownerId, provider) => accessToken(moduleId, ownerId, provider),
        async disconnect(ownerId, provider) {
          return (await depsOf()).store.deleteGrant(moduleId, ownerId, provider)
        },
        async importGrant(input) {
          const d = await depsOf()
          const at = nowOf(d)
          const inserted = await d.store.insertGrantIfAbsent({
            id: input.id,
            moduleId,
            ownerId: input.ownerId,
            provider: input.provider,
            scopes: [...input.scopes],
            accountEmail: input.accountEmail,
            refreshTokenSealed: d.seal.seal(input.refreshToken, input.id, 'refresh'),
            accessTokenSealed: input.accessToken ? d.seal.seal(input.accessToken, input.id, 'access') : null,
            accessExpiresAt: input.accessToken ? input.accessExpiresAt : null,
            createdAt: input.createdAt,
            updatedAt: at,
            via: 'own',
          })
          return inserted ? 'imported' : 'exists'
        },
      }
    },

    async completeCallback(input) {
      const provider = parseProvider(input.provider)
      const label = PROVIDER_LABEL[provider]
      if (input.error) {
        const desc = input.errorDescription ? `: ${input.errorDescription.slice(0, 200)}` : ''
        throw new OAuthError('invalid', `${label} did not allow access (${input.error.slice(0, 100)}${desc}). Start connecting again.`)
      }
      if (typeof input.state !== 'string' || !input.state) throw new OAuthError('invalid', 'The sign-in answer has no state: start connecting again.')
      if (typeof input.code !== 'string' || !input.code) throw new OAuthError('invalid', 'The sign-in answer has no code: start connecting again.')
      const d = await depsOf()
      const at = nowOf(d)
      const st = await d.store.takeState(input.state, at)
      if (!st || st.provider !== provider || st.via !== 'own') throw new OAuthError('invalid', 'This connect link expired or was used already: start connecting again.')
      if (input.signedInAs !== null && input.signedInAs !== st.ownerId) {
        throw new OAuthError('forbidden', 'This connect was started by someone else: sign in as that person, or start connecting yourself.')
      }
      const declaration = declarations.get(st.moduleId)
      if (!declaration || !(await d.isActive(st.moduleId))) {
        throw new OAuthError('unavailable', `Module ${st.moduleId} is not running, so its sign-in can't finish: switch it on and start connecting again.`)
      }
      const cfg = await configOf(d, provider)
      const tokens = await exchangeCode(cfg, { code: input.code, verifier: st.codeVerifier, redirectUri: st.redirectUri, scopes: st.scopes }, d.fetch, at)
      requireGranted(provider, declaration.providers[provider]?.scopes ?? [], tokens.grantedScopes)
      const email = await accountEmail(provider, tokens, d.fetch)
      const existing = await d.store.grant(st.moduleId, st.ownerId, provider)
      const id = existing?.id ?? idOf(d)
      const row = await d.store.saveGrant({
        id,
        moduleId: st.moduleId,
        ownerId: st.ownerId,
        provider,
        scopes: st.scopes,
        accountEmail: email,
        refreshTokenSealed: d.seal.seal(tokens.refreshToken, id, 'refresh'),
        accessTokenSealed: d.seal.seal(tokens.accessToken, id, 'access'),
        accessExpiresAt: tokens.expiresAt,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
        via: 'own',
      })
      const grant = toGrant(row)
      await declaration.onConnected?.(grant)
      return { returnTo: st.returnTo, grant }
    },

    async completeRelay(input) {
      const provider = parseProvider(input.provider)
      if (typeof input.state !== 'string' || !input.state) throw new OAuthError('invalid', 'The sign-in answer has no state: start connecting again.')
      if (typeof input.handoff !== 'string' || !input.handoff) throw new OAuthError('invalid', 'The sign-in answer has no handoff: start connecting again.')
      const d = await depsOf()
      const at = nowOf(d)
      const st = await d.store.takeState(input.state, at)
      if (!st || st.provider !== provider || st.via !== 'relay') throw new OAuthError('invalid', 'This connect link expired or was used already: start connecting again.')
      if (input.signedInAs !== null && input.signedInAs !== st.ownerId) {
        throw new OAuthError('forbidden', 'This connect was started by someone else: sign in as that person, or start connecting yourself.')
      }
      const declaration = declarations.get(st.moduleId)
      if (!declaration || !(await d.isActive(st.moduleId))) {
        throw new OAuthError('unavailable', `Module ${st.moduleId} is not running, so its sign-in can't finish: switch it on and start connecting again.`)
      }
      const tokens = await relayOf(d, provider).redeem(input.handoff)
      if (tokens.provider !== provider) throw new OAuthError('upstream', `The makers’ sign-in relay handed over a ${tokens.provider} sign-in for a ${provider} connect: start connecting again.`)
      requireGranted(provider, declaration.providers[provider]?.scopes ?? [], tokens.scopes)
      const existing = await d.store.grant(st.moduleId, st.ownerId, provider)
      const id = existing?.id ?? idOf(d)
      const row = await d.store.saveGrant({
        id,
        moduleId: st.moduleId,
        ownerId: st.ownerId,
        provider,
        scopes: st.scopes,
        accountEmail: tokens.account,
        refreshTokenSealed: d.seal.seal(tokens.refreshToken, id, 'refresh'),
        accessTokenSealed: d.seal.seal(tokens.accessToken, id, 'access'),
        accessExpiresAt: tokens.expiresAt,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
        via: 'relay',
      })
      const grant = toGrant(row)
      await declaration.onConnected?.(grant)
      return { returnTo: st.returnTo, grant }
    },
  }
}
