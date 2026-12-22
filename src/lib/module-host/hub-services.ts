import type * as Sdk from '../../../contracts/sdk/official'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { OAuthError } from '$lib/server/oauth/errors'
import { accountEmail, authorizationUrl, exchangeCode, newPkce, newState, refreshGrant } from '$lib/server/oauth/protocol'
import { clientConfig, identityScopes, OAUTH_PROVIDERS, PROVIDER_LABEL, type ClientSettings } from '$lib/server/oauth/providers'

/**
 * The core side of the SDK's hub services (contracts/sdk/official/hub.ts; plan/phase-module-repos.md
 * wave 3a), `ctx.hub`: written for the makers' hub modules, which run on eigenEnterprise Cloud now
 * (their module hub services are gone with them). `background` and `origin` serve every module; the
 * sign-in relay's protocol and the trace vocabulary stay because the SDK's HubServices promises them.
 * Server services (db, env, seal, the trace vocabulary) are imported when first called, so loading a
 * module touches no database and needs no env.
 */

/** The host's OAuth protocol for the sign-in relay; settings and seal read this instance's apps and key at use time. */
export const hostOAuthRelay: Sdk.OAuthRelay = {
  label: (p) => PROVIDER_LABEL[p],
  identityScopes: (p) => identityScopes(p),
  settings: async (p) => {
    const [{ appSql, createScopedDrizzle }, { env }, { dbOAuthAppStore }, { appSeal }, { sealedOAuthApps }, { resolveClientSettings }] =
      await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/env/private-env'),
        import('$lib/server/oauth/db-store'),
        import('$lib/server/oauth/seal'),
        import('$lib/server/oauth/apps'),
        import('$lib/server/oauth/providers'),
      ])
    const apps = sealedOAuthApps(dbOAuthAppStore(createScopedDrizzle(appSql)), () => appSeal(env.TENANT_MASTER_KEY))
    return resolveClientSettings(p, env as unknown as Record<string, string | undefined>, await apps.read(p))
  },
  // The settings a module passes back are the host's own ClientSettings (settings() above).
  client: (p, s) => clientConfig(p, s as ClientSettings),
  newPkce: () => newPkce(),
  newState: () => newState(),
  authorizationUrl: (c, input) => authorizationUrl(c as Parameters<typeof authorizationUrl>[0], input),
  exchangeCode: (c, input, f, now) => exchangeCode(c as Parameters<typeof exchangeCode>[0], input, f, now),
  accountEmail: (p, tokens, f) => accountEmail(p, tokens, f),
  refreshGrant: (c, rt, scopes, f, now) => refreshGrant(c as Parameters<typeof refreshGrant>[0], rt, scopes, f, now),
  seal: async () => {
    const [{ env }, { relaySeal }] = await Promise.all([import('$lib/server/env/private-env'), import('$lib/server/oauth/seal')])
    return relaySeal(env.TENANT_MASTER_KEY)
  },
  oauthError: (err) => (err instanceof OAuthError ? { code: err.code, message: err.message } : null),
}

export function officialHubServices(moduleId: string): Sdk.HubServices {
  return {
    background: {
      provideTick: (tick) => provideModuleTick(moduleId, () => tick()),
      // messages on the SDK: work that outlives its request must not use that request's connection.
      outsideRequest: async (run) => (await import('$lib/server/db')).appDbAsyncLocal.exit(run),
    },
    traceVocabulary: async () => {
      const { ERROR_CODES, LOG_CONTEXTS, RUN_KINDS } = await import('$lib/traces/enums')
      return { runKinds: RUN_KINDS, errorCodes: ERROR_CODES, logContexts: LOG_CONTEXTS }
    },
    origin: async () => {
      const [{ env }, { normalizeAuthOrigin }] = await Promise.all([import('$lib/server/env/private-env'), import('$lib/server/auth')])
      return normalizeAuthOrigin(env.ORIGIN)
    },
    oauthRelay: hostOAuthRelay,
  }
}

// ── compile-time conformance: the SDK's relay types are the host's ─────────────────────────────
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T
export type _HubConformance = [
  Assert<Equal<Sdk.OAuthProviderId, (typeof OAUTH_PROVIDERS)[number]>>,
  Assert<Equal<Sdk.OAuthRefreshOutcome, import('$lib/server/oauth/protocol').RefreshOutcome>>,
  Assert<Equal<Sdk.RelaySeal, import('$lib/server/oauth/seal').RelaySeal>>,
  Assert<Sdk.HubModuleManifest extends import('$lib/kernel/modules').ModuleManifest ? true : false>,
]
