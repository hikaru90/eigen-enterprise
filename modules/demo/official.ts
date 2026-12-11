// The demo company as an official module (plan/phase-module-releases.md §10): built by scripts/module-build
// into modules-dist/demo/<version>/ and loaded by the core's module host at boot. It has no pages or
// endpoints. Its tables (demo guest access) stay core auth's (ctx.auth.guestAccess). It is NOT a system
// module: off on every company until the owner switches it on. Its approval gate (seed, guest access) is
// on the manifest. It imports only the SDK (plan/phase-module-repos.md R1).
import { defineOfficialModule, type OfficialModuleContext } from '../../contracts/sdk/official'
import { demoPorts } from './live'
import { demoManifest } from './manifest'
import { createDemoTools } from './tools'

export default defineOfficialModule({
  manifest: demoManifest,
  // The seed drives the kernel's own registry, as the owner and each teammate.
  tools: (ctx: OfficialModuleContext) =>
    createDemoTools({ registry: () => ctx.registry, ports: async () => demoPorts(ctx) }),
})
