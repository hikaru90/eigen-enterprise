import type { TraceHubDeps } from './service'
import { dbHubTraceStore } from './db-store'
import { TRACE_HUB_MODULE_ID } from './manifest'

/** Live wiring of the hub's reads: the DB store over the app pool and the wall clock (ingest auth is wired in $lib/server/traces/hub-route). */

let deps: Pick<TraceHubDeps, 'store' | 'now'> | null = null

export async function traceHubReadDeps(): Promise<Pick<TraceHubDeps, 'store' | 'now'>> {
  if (deps) return deps
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  deps = { store: dbHubTraceStore(createScopedDrizzle(appSql)), now: () => Date.now() }
  return deps
}

/** Whether this install is the makers' trace hub (the owner switched the module on). */
export async function traceHubActive(): Promise<boolean> {
  const { appKernel } = await import('$lib/server/boot')
  return (await appKernel()).activations.get(TRACE_HUB_MODULE_ID)
}

/** The makers' hub (trace-hub active): roll up finished days and drop expired / revoked spans, at most hourly. */
let lastRetention = 0
export async function traceHubRetentionTick(now = Date.now()): Promise<void> {
  if (now - lastRetention < 60 * 60_000) return
  if (!(await traceHubActive())) return
  lastRetention = now
  const { runRetention } = await import('./service')
  const out = await runRetention(await traceHubReadDeps())
  if (out.rolledUp + out.expired + out.revoked > 0) console.info('[trace-hub] retention', out)
}
