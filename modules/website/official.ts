// Website as an official module (plan/phase-module-releases.md §10; on the SDK: plan/phase-module-repos.md):
// built by scripts/module-build into modules-dist/website/<version>/ and loaded by the core's module host
// at boot. Its pages (/m/website and the public site /s, outside the shell) and endpoints
// (/m/website/apps/…, /api/website/contact, /api/github/webhook, /settings/hosting/github/{callback,installed})
// are routes/; they reach the module's context through context.ts, which tools(ctx) and start(ctx) bind.
// Its tables live in its own schema mod_website (schema.ts; adopted from the company schema by the host).
// It owns the `website`, `substrate` and `github` tool namespaces; the company's server through ctx.server /
// ctx.hosting, GitHub through ctx.github. Its approval gate and system seeding are on the manifest.
// start() provides its brain backfill (published pages → the company brain, brain-report.ts); stop() takes it back.
import { brainIntakeOf, defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { createActivityTools } from './activity-tools'
import { createDomainTools } from './apps/domain-tools'
import { createAppTools } from './apps/tools'
import { createUsageTools } from './apps/usage-tools'
import { bindWebsiteContext } from './context'
import { createWebsiteFoundingTools } from './founding-tools'
import { createGitHubConnectTools } from './github/connect-tools'
import { createGitHubTools } from './github/tools'
import { createSubstrateTools } from './hosting/tools'
import { websiteManifest } from './manifest'
import { createWebsiteTools } from './tools'

let unprovide: (() => void) | null = null

export default defineOfficialModule({
  manifest: websiteManifest,
  start: (ctx: OfficialModuleContext) => {
    bindWebsiteContext(ctx)
    unprovide = brainIntakeOf(ctx).provideBackfill(async () => {
      const [{ backfillWebsite }, { defaultWebsiteStore }] = await Promise.all([import('./brain-report'), import('./store')])
      return { pages: await backfillWebsite(defaultWebsiteStore()) }
    })
  },
  stop: () => {
    unprovide?.()
    unprovide = null
  },
  tools: (ctx: OfficialModuleContext) => {
    bindWebsiteContext(ctx)
    return [
      ...createWebsiteTools(),
      ...createWebsiteFoundingTools(),
      ...createSubstrateTools(),
      ...createGitHubTools(),
      ...createGitHubConnectTools(),
      ...createAppTools(),
      ...createDomainTools(),
      ...createUsageTools(),
      ...createActivityTools(),
    ]
  },
})
