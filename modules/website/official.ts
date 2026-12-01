// Website as an official module (plan/phase-module-releases.md §10): built by scripts/module-build into
// modules-dist/website/<version>/ and loaded by the core's module host at boot. Its pages (/m/website and
// the public site /s, outside the shell) and endpoints (/m/website/apps/…, /api/website/contact,
// /api/github/webhook, /settings/hosting/github/{callback,installed}) are routes/; its tables stay in the
// core's schema (website.schema.ts, website-services.schema.ts, the GitHub tables). It owns the `website`,
// `substrate` and `github` tool namespaces. Its approval gate and system seeding are on the manifest.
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

export default {
  manifest: websiteManifest,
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
