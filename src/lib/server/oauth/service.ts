import type { OAuthApps } from './apps'
import type { GrantSeal } from './seal'
import type { GrantRow, OAuthStore } from './store'
import { randomUUID } from 'node:crypto'
import { OAuthError } from './errors'
import { accountEmail, authorizationUrl, exchangeCode, newPkce, newState, refreshAccess, type Fetch } from './protocol'
import {
  OAUTH_PROVIDERS,
  PROVIDER_LABEL,
  clientConfig,
  genericCallbackPath,
  identityScopes,
  parseProvider,
  resolveClientSettings,
  type Env,
  type OAuthProviderId,
} from './providers'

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
  configured: boolean
  missing: string[]
  usesFormerNames: boolean
  conflict: string | null
  /** Where the client comes from: Settings → Sign-in apps or the server env (null: not set up, or conflicting). */
  source: 'settings' | 'server' | null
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

  async function accessToken(moduleId: string, ownerId: string, provider: OAuthProviderId): Promise<string> {
    const d = await depsOf()
    const g = await d.store.grant(moduleId, ownerId, provider)
    if (!g) throw new OAuthError('not_found', `No ${PROVIDER_LABEL[provider]} account is connected for this (${moduleId}).`)
    const at = nowOf(d)
    if (g.accessTokenSealed && g.accessExpiresAt && g.accessExpiresAt.getTime() - EXPIRY_SLACK_MS > at.getTime()) {
      return d.seal.open(g.accessTokenSealed, g.id, 'access')
    }
    const refresh = d.seal.open(g.refreshTokenSealed, g.id, 'refresh')
    const t = await refreshAccess(await configOf(d, provider), refresh, g.scopes, d.fetch, at)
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
              return { provider: p, label: PROVIDER_LABEL[p], configured: s.configured, missing: s.missing, usesFormerNames: s.usesFormerNames, conflict: s.conflict, source: s.source }
            }),
          )
        },
        async start(input) {
          const provider = parseProvider(input.provider)
          const decl = declared(moduleId, provider)
          checkReturnTo(input.returnTo)
          if (!input.ownerId) throw new OAuthError('invalid', 'A sign-in needs the person it is for')
          const d = await depsOf()
          const cfg = await configOf(d, provider)
          if (!d.origin.trim()) throw new Error('oauth: the console origin (ORIGIN) is not set, so there is no callback URL')
          const redirectUri = new URL(decl.callbackPath ?? genericCallbackPath(provider), d.origin).href
          const scopes = [...new Set([...identityScopes(provider), ...decl.scopes])]
          const { verifier, challenge } = newPkce()
          const state = newState()
          const expiresAt = new Date(nowOf(d).getTime() + STATE_TTL_MS)
          await d.store.putState({ state, moduleId, ownerId: input.ownerId, provider, scopes, codeVerifier: verifier, redirectUri, returnTo: input.returnTo, expiresAt })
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
      if (!st || st.provider !== provider) throw new OAuthError('invalid', 'This connect link expired or was used already: start connecting again.')
      if (input.signedInAs !== null && input.signedInAs !== st.ownerId) {
        throw new OAuthError('forbidden', 'This connect was started by someone else: sign in as that person, or start connecting yourself.')
      }
      const declaration = declarations.get(st.moduleId)
      if (!declaration || !(await d.isActive(st.moduleId))) {
        throw new OAuthError('unavailable', `Module ${st.moduleId} is not running, so its sign-in can't finish: switch it on and start connecting again.`)
      }
      const cfg = await configOf(d, provider)
      const tokens = await exchangeCode(cfg, { code: input.code, verifier: st.codeVerifier, redirectUri: st.redirectUri, scopes: st.scopes }, d.fetch, at)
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
      })
      const grant = toGrant(row)
      await declaration.onConnected?.(grant)
      return { returnTo: st.returnTo, grant }
    },
  }
}
