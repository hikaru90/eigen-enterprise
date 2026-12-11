// The makers' sign-in relay as an official module (plan/phase-module-repos.md wave 3a,
// plan/phase-connect-relay.md R1): built by scripts/module-build and loaded by the core's module host;
// it imports only the SDK. Its machine endpoints (/api/hub/connect/**) are routes/ (the core keeps one
// forwarder for the mount); the OAuth protocol, this instance's sign-in apps and the relay seal are the
// host's (hubServices(ctx).oauthRelay). Its tables stay in the company schema (schema.ts). Never
// self-seeded: off until the owner switches it on, on the makers' instance only. start() provides the
// sweep as the module's job-queue tick (at most once a minute, only while on); stop() takes it back.
import { defineOfficialModule, hubServices, type OfficialModuleContext } from '../../contracts/sdk/official'
import { bindConnectHubContext } from './context'
import { connectHubManifest } from './manifest'
import { createConnectHubTools } from './tools'

let unprovide: (() => void) | null = null

function stop(): void {
  unprovide?.()
  unprovide = null
}

export default defineOfficialModule({
  manifest: connectHubManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindConnectHubContext(ctx)
    return createConnectHubTools({
      deps: async () => (await import('./live')).connectHubDeps(ctx),
      active: async () => (await import('./live')).connectHubActive(ctx),
    })
  },
  start: (ctx: OfficialModuleContext) => {
    bindConnectHubContext(ctx)
    stop()
    unprovide = hubServices(ctx).background.provideTick(async () => (await import('./live')).connectHubSweepTick(ctx))
  },
  stop,
})
