import type { OfficialModuleManifestFull } from 'eigen-sdk/official'
import { APP_AGENT_GATED_TOOLS, APP_TOOL_NAMES } from './apps/manifest'
import { GITHUB_CONNECT_TOOL_NAMES, GITHUB_TOOL_NAMES } from './github/manifest'
import { SUBSTRATE_TOOL_NAMES } from './hosting/manifest'

export const WEBSITE_MODULE_ID = 'website'

/** The module page's activity read (plan/phase-website-apps-ux.md W5). */
export const WEBSITE_ACTIVITY_TOOL = 'website.activity'

/** Site-content tool names (namespace `website`). */
export const WEBSITE_TOOL_NAMES = [
  'website.create_page',
  'website.update_page',
  'website.publish_page',
  'website.delete_page',
  'website.get_page',
  'website.list_pages',
  'website.site_info',
] as const

/**
 * Website (plan/phase-platform.md step 1): the company site, plus hosting on
 * this server (ee: domains, apps, secrets; namespace `substrate`, changes by
 * a human only, D11) and GitHub as the source provider (namespace `github`).
 * Tool names are unchanged; this module owns all three namespaces. A system
 * module: self-seeded active like the kernel (a box can't forget its hosting).
 */
export const websiteManifest: OfficialModuleManifestFull = {
  id: WEBSITE_MODULE_ID,
  name: 'Website',
  version: '0.2.0',
  description: 'Your apps, services and site: link GitHub repos, deploy, domains, logs.',
  toolNamespaces: [WEBSITE_MODULE_ID, 'substrate', 'github'],
  tools: [
    ...WEBSITE_TOOL_NAMES,
    WEBSITE_ACTIVITY_TOOL,
    // The welcome's founding interview as one act (founding-tools.ts).
    'website.found_company',
    // …and the owner's way out of it (assisted onboarding's website step).
    'website.skip_founding',
    ...GITHUB_CONNECT_TOOL_NAMES,
    ...APP_TOOL_NAMES,
    // Bandwidth + memory per app (apps/usage-tools.ts).
    'website.app_usage',
    ...SUBSTRATE_TOOL_NAMES,
    ...GITHUB_TOOL_NAMES,
  ],
  permissions: { roles: ['admin', 'agent', 'service'] },
  // Published pages and docs reach the company brain (brain-report.ts).
  brain: { kinds: ['page', 'doc'] },
  approvalGated: [
    // Website founding journey: publishing is a public, owner-owned act — the journey's
    // website.publish_page artifacts gate here, surfacing as the chatbox approval card.
    'website.publish_page',
    // Connecting a GitHub repo is internal (auto in "reasonable" mode); disconnecting drops what a
    // deploy depends on, so it is destructive (plan/github-connect.md).
    'website.github_connect_repo',
    'website.github_disconnect_repo',
    // Deploying an app and setting its env change the server (owner decision 3; D11).
    ...APP_AGENT_GATED_TOOLS,
  ],
  // Self-seeded active (a box can't forget its hosting); the loader seeds it from here.
  system: true,
}
