// The central Contribute board as an official module (plan/phase-module-repos.md wave 3a,
// plan/contribute-phone-home.md §3): built by scripts/module-build and loaded by the core's module
// host; it imports only the SDK. Its machine endpoints (/api/hub/register, /api/hub/contributions/**,
// /api/hub/installs/**) are routes/ (the core keeps one forwarder per mount). Its tables stay in the
// company schema (schema.ts, reached through ctx.data.companyTables()). Never self-seeded: off until the
// owner switches it on, on the makers' instance only. Ports: contribute-hub.board (Make a wish's "All
// installs" tab), contribute-hub.install-auth (the install identity the other makers' hubs check) and
// contribute-hub.installs (the installs that are not revoked, for the module hub's listing).
import { defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindContributeHubContext } from './context'
import { installAuth, installDirectory } from './install-auth'
import { contributeHubManifest } from './manifest'
import { createContributeHubTools } from './tools'

const deps = (ctx: OfficialModuleContext) => async () => (await import('./live')).contributeHubDeps(ctx)

export default defineOfficialModule({
  manifest: contributeHubManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindContributeHubContext(ctx)
    return createContributeHubTools(deps(ctx))
  },
  ports: async (ctx: OfficialModuleContext): Promise<Record<string, unknown>> => {
    bindContributeHubContext(ctx)
    const { contributeHubBoardPort } = await import('./live')
    return {
      'contribute-hub.board': contributeHubBoardPort(ctx),
      'contribute-hub.install-auth': installAuth(deps(ctx)),
      'contribute-hub.installs': installDirectory(deps(ctx)),
    }
  },
  start: (ctx: OfficialModuleContext) => {
    bindContributeHubContext(ctx)
  },
})
