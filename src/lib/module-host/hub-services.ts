import type * as Sdk from '../../../contracts/sdk/official'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { provideModuleJobHandler } from '$lib/server/job-queue/module-jobs'
import { outputLanguageInstruction } from '$lib/server/llm/output-language'
import { CORE_API_LOCK } from '$lib/module-hub/core-api-lock'
import { CORE_API_VERSION } from '../../../contracts/core-api-version'
import { DEPRECATIONS } from '../../../contracts/deprecations'
import { OAuthError } from '$lib/server/oauth/errors'
import { accountEmail, authorizationUrl, exchangeCode, newPkce, newState, refreshGrant } from '$lib/server/oauth/protocol'
import { clientConfig, identityScopes, OAUTH_PROVIDERS, PROVIDER_LABEL, type ClientSettings } from '$lib/server/oauth/providers'

/**
 * The core side of the SDK's hub services (contracts/sdk/official/hub.ts; plan/phase-module-repos.md
 * wave 3a): what the makers' hub modules (trace-hub, contribute-hub, connect-hub) get from the host
 * as `ctx.hub`. Server services (db, env, seal, the trace vocabulary) are imported when first
 * called, so loading a module touches no database and needs no env.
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

export function officialHubServices(moduleId: string): Sdk.HubServices & { moduleHub: Sdk.ModuleHubServices } {
  return {
    background: { provideTick: (tick) => provideModuleTick(moduleId, () => tick()) },
    traceVocabulary: async () => {
      const { ERROR_CODES, LOG_CONTEXTS, RUN_KINDS } = await import('$lib/traces/enums')
      return { runKinds: RUN_KINDS, errorCodes: ERROR_CODES, logContexts: LOG_CONTEXTS }
    },
    origin: async () => {
      const [{ env }, { normalizeAuthOrigin }] = await Promise.all([import('$lib/server/env/private-env'), import('$lib/server/auth')])
      return normalizeAuthOrigin(env.ORIGIN)
    },
    oauthRelay: hostOAuthRelay,
    moduleHub: hostModuleHubServices,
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

// ── the module hub (contracts/sdk/official/module-hub.ts) ──────────────────────────────────────

/**
 * The running core's catalog for the module hub's `uses` check: contracts/core-api.lock.json,
 * CORE_API_VERSION and DEPRECATIONS (a hub box checks against its own core). Also the core's specs'
 * catalog for the composed module hub (src/lib/server/module-hub/test-fixtures.ts).
 */
export function hostModuleHubCatalog(): Sdk.ModuleHubCatalog {
  return {
    coreApi: CORE_API_VERSION,
    tools: new Set(CORE_API_LOCK.tools.map((t) => t.name)),
    events: new Set(CORE_API_LOCK.events.map((e) => e.type)),
    slots: new Set((CORE_API_LOCK.uiSlots as { name: string }[]).map((s) => s.name)),
    deprecated: new Set(DEPRECATIONS.map((d) => d.item)),
  }
}

/** The module hub's host services; env, the owner and the job queue resolve at use and fail loud when unset. */
export const hostModuleHubServices: Sdk.ModuleHubServices = {
  catalog: () => hostModuleHubCatalog(),
  signingKey: async () => {
    const { env } = await import('$lib/server/env/private-env')
    const key = env.MODULE_HUB_SIGNING_KEY?.trim()
    if (!key) throw new Error('the module hub signing key is not set (MODULE_HUB_SIGNING_KEY, an ee secret on the hub box): no receipt can be issued')
    return key
  },
  stateDir: async () => (await import('$lib/server/env/private-env')).env.EE_STATE_DIR,
  companyOwnerId: async () => (await import('$lib/server/llm/company-provider')).companyOwnerId(),
  outputLanguage: async (personId) => (await import('$lib/server/llm/user-language')).userOutputLanguage(personId),
  outputLanguageInstruction: (language) => outputLanguageInstruction(language),
  jobs: {
    provide: (jobType, handler) => provideModuleJobHandler(jobType, (job) => handler(job)),
    enqueueForPerson: async ({ personId, jobType, runAfter, dedupeKey, payload }) => {
      const { enqueueUserJob } = await import('$lib/server/job-queue/enqueue')
      await enqueueUserJob({ userId: personId, jobType, runAfter, dedupeKey, payload })
    },
  },
}
