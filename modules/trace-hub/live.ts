import type { TraceHubDeps } from './service'
import { drizzle } from 'drizzle-orm/postgres-js'
import { hubServices, type HubInstallAuth, type OfficialModuleContext } from '../../contracts/sdk/official'
import { dbHubTraceStore } from './db-store'
import { InstallRefused } from './http'
import { TRACE_HUB_MODULE_ID } from './manifest'
import * as schema from './schema'

/**
 * Live wiring of the hub (imported lazily, so loading the module touches no database), all through
 * the SDK context: the DB store over the app pool (company-level tables, schema.ts), the wall clock,
 * the core's trace vocabulary, and the install signature check — the Contribute hub's, through its
 * port `contribute-hub.install-auth` (one identity per install, its replay + rate limits included).
 */

let reads: Pick<TraceHubDeps, 'store' | 'now'> | null = null

export async function traceHubReadDeps(ctx: OfficialModuleContext): Promise<Pick<TraceHubDeps, 'store' | 'now'>> {
  if (reads) return reads
  reads = { store: dbHubTraceStore(drizzle(await ctx.data.companyTables(), { schema })), now: () => Date.now() }
  return reads
}

export async function traceHubDeps(ctx: OfficialModuleContext): Promise<TraceHubDeps> {
  const hub = hubServices(ctx)
  return {
    ...(await traceHubReadDeps(ctx)),
    vocabulary: () => hub.traceVocabulary(),
    authenticate: async (req) => {
      const out = await (await ctx.ports.get<HubInstallAuth>('contribute-hub.install-auth')).authenticate(req)
      if (!out.ok) throw new InstallRefused(out.status, out.code, out.message)
      return { installId: out.installId }
    },
  }
}

/** Whether this install is the makers' trace hub (the owner switched the module on). */
export function traceHubActive(ctx: OfficialModuleContext): Promise<boolean> {
  return ctx.activations.get(TRACE_HUB_MODULE_ID)
}

/** The makers' hub (trace-hub active): roll up finished days and drop expired / revoked spans, at most hourly. */
let lastRetention = 0
export async function traceHubRetentionTick(ctx: OfficialModuleContext, now = Date.now()): Promise<void> {
  if (now - lastRetention < 60 * 60_000) return
  if (!(await traceHubActive(ctx))) return
  lastRetention = now
  const { runRetention } = await import('./service')
  const out = await runRetention(await traceHubReadDeps(ctx))
  if (out.rolledUp + out.expired + out.revoked > 0) console.info('[trace-hub] retention', out)
}
