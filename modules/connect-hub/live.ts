import type { ConnectHubDeps } from './service'
import { drizzle } from 'drizzle-orm/postgres-js'
import { hubServices, type HubInstallAuth, type OfficialModuleContext } from '../../contracts/sdk/official'
import { InstallRefused } from './http'
import { CONNECT_HUB_MODULE_ID } from './manifest'
import * as schema from './schema'

/**
 * Live wiring of the relay (imported lazily, so loading the module touches no database), all
 * through the SDK context: the DB store over the app pool (company-level tables, schema.ts), the
 * Contribute hub's signed-request check through its port `contribute-hub.install-auth` (one
 * identity per install), and from the host: the relay seal (TENANT_MASTER_KEY), this instance's
 * own resolved Google / Microsoft app (Settings → Sign-in apps or env, read at use time), the OAuth
 * protocol and its origin.
 */

let deps: Promise<ConnectHubDeps> | null = null

export function connectHubDeps(ctx: OfficialModuleContext): Promise<ConnectHubDeps> {
  deps ??= (async (): Promise<ConnectHubDeps> => {
    const hub = hubServices(ctx)
    const { dbConnectHubStore } = await import('./db-store')
    const origin = await hub.origin()
    return {
      store: dbConnectHubStore(drizzle(await ctx.data.companyTables(), { schema })),
      authenticate: async (req) => {
        const out = await (await ctx.ports.get<HubInstallAuth>('contribute-hub.install-auth')).authenticate(req)
        if (!out.ok) throw new InstallRefused(out.status, out.code, out.message)
        return { installId: out.installId }
      },
      seal: () => hub.oauthRelay.seal(),
      settings: (p) => hub.oauthRelay.settings(p),
      oauth: hub.oauthRelay,
      origin: () => origin,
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
export function connectHubActive(ctx: OfficialModuleContext): Promise<boolean> {
  return ctx.activations.get(CONNECT_HUB_MODULE_ID)
}

/** The relay (connect-hub active): drop expired sign-ins in flight and unredeemed handoffs, at most once a minute. */
let lastSweep = 0
export async function connectHubSweepTick(ctx: OfficialModuleContext, now = Date.now()): Promise<void> {
  if (now - lastSweep < 60_000) return
  if (!(await connectHubActive(ctx))) return
  lastSweep = now
  const { sweep } = await import('./service')
  const out = await sweep(await connectHubDeps(ctx))
  if (out.states + out.handoffs > 0) console.info('[connect-hub] swept expired', out)
}
