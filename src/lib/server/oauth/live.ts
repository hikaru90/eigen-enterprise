import type { HostOAuth, HostOAuthDeps } from './service'
import { createHostOAuth } from './service'

/**
 * Live wiring of the host OAuth service (plan/phase-seo-modules.md S5): the DB store over the app
 * pool, the grant seal from TENANT_MASTER_KEY, the provider client settings from the os workload's
 * env (read at use time, so `ee secret set os …` takes effect on the next deploy without code), the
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
    const { dbOAuthStore } = await import('./db-store')
    const { grantSeal } = await import('./seal')
    const { OAUTH_PROVIDERS, resolveClientSettings } = await import('./providers')
    const envRecord = env as unknown as Record<string, string | undefined>
    for (const p of OAUTH_PROVIDERS)
      if (resolveClientSettings(p, envRecord).usesFormerNames)
        console.warn(`[oauth] ${p} sign-in runs on Calendar's former setting names: rename them to the ${p.toUpperCase()}_OAUTH_* names (plan/calendar-oauth-setup.md)`)
    return {
      store: dbOAuthStore(createScopedDrizzle(appSql)),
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
    }
  })().catch((err) => {
    deps = null
    throw err
  })
  return deps
}

/** The server's host OAuth service. */
export function hostOAuth(): HostOAuth {
  host ??= createHostOAuth(liveDeps)
  return host
}
