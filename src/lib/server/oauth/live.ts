import type { HostOAuth, HostOAuthDeps } from './service'
import { createHostOAuth } from './service'

/**
 * Live wiring of the host OAuth service (plan/phase-seo-modules.md S5): the DB store over the app
 * pool, the grant seal from TENANT_MASTER_KEY, the provider client settings from Settings → Sign-in
 * apps (oauth_app, read at use time) and the os workload's env (`ee secret set os …` takes effect on
 * the next deploy without code), the
 * console origin for callback URLs, and the kernel's module activations. One per server: module
 * declarations live in it, so the generic callback finds the module that started a sign-in.
 */

let deps: Promise<HostOAuthDeps> | null = null
let host: HostOAuth | null = null

function liveDeps(): Promise<HostOAuthDeps> {
  deps ??= (async (): Promise<HostOAuthDeps> => {
    const { appSql, createScopedDrizzle } = await import('$lib/server/db')
    const { env } = await import('$lib/server/env/private-env')
    const { normalizeAuthOrigin } = await import('$lib/server/auth')
    const { boundModuleActivations } = await import('$lib/module-host/ports')
    const { dbOAuthAppStore, dbOAuthStore } = await import('./db-store')
    const { appSeal, grantSeal } = await import('./seal')
    const { sealedOAuthApps } = await import('./apps')
    const { liveRelay } = await import('./relay-live')
    const { isHosted } = await import('$lib/server/hosted')
    const { OAUTH_PROVIDERS, resolveClientSettings } = await import('./providers')
    const envRecord = env as unknown as Record<string, string | undefined>
    for (const p of OAUTH_PROVIDERS)
      if (resolveClientSettings(p, envRecord, null).usesFormerNames)
        console.warn(`[oauth] ${p} sign-in runs on Calendar's former setting names: rename them to the ${p.toUpperCase()}_OAUTH_* names (plan/calendar-oauth-setup.md)`)
    return {
      store: dbOAuthStore(createScopedDrizzle(appSql)),
      apps: sealedOAuthApps(dbOAuthAppStore(createScopedDrizzle(appSql)), () => appSeal(env.TENANT_MASTER_KEY)),
      get seal() {
        return grantSeal(env.TENANT_MASTER_KEY)
      },
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(20_000) }),
      get env() {
        return envRecord
      },
      get origin() {
        return normalizeAuthOrigin(env.ORIGIN)
      },
      isActive: (moduleId) => boundModuleActivations().get(moduleId),
      get relay() {
        return liveRelay()
      },
      hosted: isHosted(),
    }
  })().catch((err) => {
    deps = null
    throw err
  })
  return deps
}

/** Settings → Sign-in apps over the live DB, env and console origin (the settings.oauth_app_* tools). */
export async function liveOAuthAppsAdmin(): Promise<import('./apps').OAuthAppsAdminDeps> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  const { env } = await import('$lib/server/env/private-env')
  const { normalizeAuthOrigin } = await import('$lib/server/auth')
  const { dbOAuthAppStore } = await import('./db-store')
  const { appSeal } = await import('./seal')
  const { liveRelay } = await import('./relay-live')
  const { isHosted } = await import('$lib/server/hosted')
  return {
    store: dbOAuthAppStore(createScopedDrizzle(appSql)),
    seal: () => appSeal(env.TENANT_MASTER_KEY),
    env: env as unknown as Record<string, string | undefined>,
    origin: () => normalizeAuthOrigin(env.ORIGIN),
    relay: liveRelay,
    hosted: isHosted(),
  }
}

/** The server's host OAuth service. */
export function hostOAuth(): HostOAuth {
  host ??= createHostOAuth(liveDeps)
  return host
}
