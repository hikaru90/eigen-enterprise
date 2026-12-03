// Website as an official module (plan/phase-module-releases.md §10): built by scripts/module-build into
// modules-dist/website/<version>/ and loaded by the core's module host at boot. Its pages (/m/website and
// the public site /s, outside the shell) and endpoints (/m/website/apps/…, /api/website/contact,
// /api/github/webhook, /settings/hosting/github/{callback,installed}) are routes/; its tables stay in the
// core's schema (website.schema.ts, website-services.schema.ts, the GitHub tables). It owns the `website`,
// `substrate` and `github` tool namespaces. Its approval gate and system seeding are on the manifest.
// start() provides its brain backfill (published pages → the company brain, brain-report.ts); stop() takes it back.
import { provideBrainBackfill } from '$lib/server/brain/intake/backfill'
import { createActivityTools } from './activity-tools'
import { createDomainTools } from './apps/domain-tools'
import { createAppTools } from './apps/tools'
import { createUsageTools } from './apps/usage-tools'
import { createWebsiteFoundingTools } from './founding-tools'
import { createGitHubConnectTools } from './github/connect-tools'
import { createGitHubTools } from './github/tools'
import { createSubstrateTools } from './hosting/tools'
import { websiteManifest } from './manifest'
import { createWebsiteTools } from './tools'

let unprovide: (() => void) | null = null

export default {
  manifest: websiteManifest,
  start: () => {
    unprovide = provideBrainBackfill(websiteManifest.id, async () => {
      const [{ backfillWebsite }, { defaultWebsiteStore }] = await Promise.all([import('./brain-report'), import('./store')])
      return { pages: await backfillWebsite(defaultWebsiteStore()) }
    })
  },
  stop: () => {
    unprovide?.()
    unprovide = null
  },
  tools: () => [
    ...createWebsiteTools(),
    ...createWebsiteFoundingTools(),
    ...createSubstrateTools(),
    ...createGitHubTools(),
    ...createGitHubConnectTools(),
    ...createAppTools(),
    ...createDomainTools(),
    ...createUsageTools(),
    ...createActivityTools(),
  ],
}
