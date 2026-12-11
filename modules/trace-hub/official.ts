// The makers' trace hub as an official module (plan/phase-module-repos.md wave 3a, plan/traces-phone-home.md
// T3): built by scripts/module-build and loaded by the core's module host; it imports only the SDK.
// Its machine endpoints (/api/hub/traces/**) are routes/ (the core keeps one forwarder for the mount).
// Its tables stay in the company schema (schema.ts, reached through ctx.data.companyTables()). Never
// self-seeded: off until the owner switches it on, on the makers' box only. start() provides the
// retention pass as the module's job-queue tick (at most hourly, only while on); stop() takes it back.
import { defineOfficialModule, hubServices, type OfficialModuleContext } from '../../contracts/sdk/official'
import { bindTraceHubContext } from './context'
import { traceHubManifest } from './manifest'
import { createTraceHubTools } from './tools'

let unprovide: (() => void) | null = null

function stop(): void {
  unprovide?.()
  unprovide = null
}

export default defineOfficialModule({
  manifest: traceHubManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindTraceHubContext(ctx)
    return createTraceHubTools(async () => (await import('./live')).traceHubReadDeps(ctx))
  },
  start: (ctx: OfficialModuleContext) => {
    bindTraceHubContext(ctx)
    stop()
    unprovide = hubServices(ctx).background.provideTick(async () => (await import('./live')).traceHubRetentionTick(ctx))
  },
  stop,
})
