import type { OfficialModuleContext } from './module'

/**
 * Sign-in with an outside provider and sealed secrets for an official module (plan/phase-seo-modules.md
 * S5, plan/phase-module-repos.md R3, wave 3b). The core's host OAuth service keeps every token
 * (sealed, refreshed); a module declares what it needs and gets a client that never hands out a
 * refresh token. `ctx.secrets` seals a secret the module was given (an API key) for its own table.
 * Both are injected by the core's module host (src/lib/module-host/context.ts); `oauthOf(ctx)` and
 * `secretsOf(ctx)` read them and fail loud without. Structurally the core's own types
 * (src/lib/server/oauth/service.ts, src/lib/module-host/secrets.ts); official-sdk.ts proves it.
 */

export type OAuthProviderId = 'google' | 'microsoft'

export type OAuthProviderDeclaration = {
  /** The module's scopes; the host adds the identity scopes (address + refresh token). */
  scopes: readonly string[]
}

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
  source: 'settings' | 'server' | null
  via: 'own' | 'relay' | null
  relayReason: string | null
}

export type ModuleOAuthClient = {
  readonly moduleId: string
  providers(): Promise<OAuthProviderStatus[]>
  /** Starts a sign-in for `ownerId`: the URL they open (valid ten minutes). `returnTo` is a path on this site. */
  start(input: { ownerId: string; provider: unknown; returnTo: string }): Promise<{ provider: OAuthProviderId; authorizationUrl: string; expiresAt: Date }>
  grant(ownerId: string, provider: OAuthProviderId): Promise<OAuthGrant | null>
  /** A valid access token for the owner's grant (refreshed by the host); not_found without one. */
  accessToken(ownerId: string, provider: OAuthProviderId): Promise<string>
  /** Deletes the stored tokens; false when there were none. */
  disconnect(ownerId: string, provider: OAuthProviderId): Promise<boolean>
}

export type ModuleOAuth = {
  /** Declares what the module needs (per provider, its scopes) and returns its client. */
  client(moduleId: string, declaration: { providers: Partial<Record<OAuthProviderId, OAuthProviderDeclaration>> }): ModuleOAuthClient
}

export type ModuleSecretSeal = {
  seal(name: string, value: string): string
  open(name: string, sealed: string): string
}

export type ModuleSecrets = {
  /** The seal of one module's secrets (fails loud where the server has no master key). */
  sealer(moduleId: string): Promise<ModuleSecretSeal>
}

/** Why the host OAuth service refused (its OAuthError codes). */
export type OAuthErrorCode = 'invalid' | 'forbidden' | 'not_found' | 'upstream' | 'not_configured' | 'unavailable'

/**
 * The code of a host OAuth refusal, or null for any other error. The host's OAuthError is the core's
 * class, which a module bundle does not share, so it is recognised by its name and code.
 */
export function oauthErrorCode(err: unknown): OAuthErrorCode | null {
  if (!(err instanceof Error) || err.name !== 'OAuthError') return null
  const code = (err as Error & { code?: unknown }).code
  return typeof code === 'string' ? (code as OAuthErrorCode) : null
}

/** An OAuth refusal the way the host throws one (for a module's tests and fakes). */
export function oauthError(code: OAuthErrorCode, message: string): Error {
  const err = new Error(message) as Error & { code: OAuthErrorCode }
  err.name = 'OAuthError'
  err.code = code
  return err
}

export type WithOAuth = { oauth: ModuleOAuth; secrets: ModuleSecrets }

/** The host OAuth service of this module's context; throws when the host injected none. */
export function oauthOf(ctx: OfficialModuleContext): ModuleOAuth {
  const oauth = (ctx as OfficialModuleContext & Partial<WithOAuth>).oauth
  if (!oauth) throw new Error(`module ${ctx.moduleId}: its context has no oauth service (the core's module host injects ctx.oauth)`)
  return oauth
}

/** The sealed-secrets service of this module's context; throws when the host injected none. */
export function secretsOf(ctx: OfficialModuleContext): ModuleSecrets {
  const secrets = (ctx as OfficialModuleContext & Partial<WithOAuth>).secrets
  if (!secrets) throw new Error(`module ${ctx.moduleId}: its context has no secrets service (the core's module host injects ctx.secrets)`)
  return secrets
}
