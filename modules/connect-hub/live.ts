import type { ConnectHubDeps } from './service'
import { CONNECT_HUB_MODULE_ID } from './manifest'

/**
 * Live wiring of the relay: the DB store over the app pool, the Contribute hub's signed-request
 * check (one identity per install), the relay seal from TENANT_MASTER_KEY, this instance's own
 * resolved Google / Microsoft app (Settings → Sign-in apps or env, read at use time) and its origin.
 */

let deps: Promise<ConnectHubDeps> | null = null

export function connectHubDeps(): Promise<ConnectHubDeps> {
  deps ??= (async (): Promise<ConnectHubDeps> => {
    const { appSql, createScopedDrizzle } = await import('$lib/server/db')
    const { env } = await import('$lib/server/env/private-env')
    const { normalizeAuthOrigin } = await import('$lib/server/auth')
    const { dbOAuthAppStore } = await import('$lib/server/oauth/db-store')
    const { appSeal, relaySeal } = await import('$lib/server/oauth/seal')
    const { sealedOAuthApps } = await import('$lib/server/oauth/apps')
    const { resolveClientSettings } = await import('$lib/server/oauth/providers')
    const { contributeHubDeps } = await import('../contribute-hub/live')
    const { authenticate } = await import('../contribute-hub/service')
    const { dbConnectHubStore } = await import('./db-store')
    const envRecord = env as unknown as Record<string, string | undefined>
    const apps = sealedOAuthApps(dbOAuthAppStore(createScopedDrizzle(appSql)), () => appSeal(env.TENANT_MASTER_KEY))
    const contribute = await contributeHubDeps()
    return {
      store: dbConnectHubStore(createScopedDrizzle(appSql)),
      authenticate: async (req) => ({ installId: (await authenticate(contribute, req)).installId }),
      seal: () => relaySeal(env.TENANT_MASTER_KEY),
      settings: async (p) => resolveClientSettings(p, envRecord, await apps.read(p)),
      origin: () => normalizeAuthOrigin(env.ORIGIN),
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(20_000) }),
      now: () => Date.now(),
    }
  })().catch((err) => {
    deps = null
    throw err
  })
  return deps
}

/** Whether this instance is the makers' relay (the owner switched the module on). */
export async function connectHubActive(): Promise<boolean> {
  const { appKernel } = await import('$lib/server/boot')
  return (await appKernel()).activations.get(CONNECT_HUB_MODULE_ID)
}

/** The relay (connect-hub active): drop expired sign-ins in flight and unredeemed handoffs, at most once a minute. */
let lastSweep = 0
export async function connectHubSweepTick(now = Date.now()): Promise<void> {
  if (now - lastSweep < 60_000) return
  if (!(await connectHubActive())) return
  lastSweep = now
  const { sweep } = await import('./service')
  const out = await sweep(await connectHubDeps())
  if (out.states + out.handoffs > 0) console.info('[connect-hub] swept expired', out)
}
