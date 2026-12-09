/**
 * The host OAuth service (plan/phase-seo-modules.md S5): what a module uses to connect a person's
 * Google / Microsoft account. Official modules get it as `ctx.oauth` (src/lib/module-host/context.ts).
 */
export { OAUTH_ERROR_STATUS, OAuthError } from './errors'
export { hostOAuth } from './live'
export { OAUTH_PROVIDERS, PROVIDER_LABEL, type OAuthProviderId } from './providers'
export type { HostOAuth, ImportGrantInput, OAuthClient, OAuthDeclaration, OAuthGrant, OAuthProviderDeclaration, OAuthProviderStatus } from './service'
