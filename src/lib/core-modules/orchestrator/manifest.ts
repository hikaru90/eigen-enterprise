import type { ModuleManifest } from '$lib/kernel/modules'
import { BROWSER_TOOL_NAMES } from './browser/manifest'
import { REPO_TOOL_NAMES } from './repo/manifest'
import { ROADMAP_TOOL_NAMES } from './roadmap/manifest'
import { WEB_TOOL_NAMES } from './web/manifest'

export const ORCHESTRATOR_MODULE_ID = 'orchestrator'

/**
 * The agent's own machinery (plan/phase-platform.md step 1): repo hands
 * (namespace `repo`) and the build log / roadmap (`roadmap`). Internal: no owner-facing module card or page; the
 * tools stay available to the agent under their existing names.
 */
export const orchestratorManifest: ModuleManifest = {
  id: ORCHESTRATOR_MODULE_ID,
  name: 'Agent tools',
  version: '0.1.0',
  description: "The agent's own hands: repo worktrees and the build log.",
  internal: true,
  toolNamespaces: [ORCHESTRATOR_MODULE_ID, 'repo', 'roadmap'],
  tools: [...REPO_TOOL_NAMES, ...ROADMAP_TOOL_NAMES],
  permissions: { roles: ['owner', 'admin', 'agent'] },
}

export const WEB_MODULE_ID = 'web'

/**
 * The web (`web`: open a link, search, for people, co-workers and agents; `browser`: a co-worker's own real
 * browser, which a person can watch and sign in to). A module of its own because the agent's repo hands above
 * stay off until a deployer switches them on, and these must not: it is switched on at every boot
 * (SYSTEM_MODULE_IDS, modules/index.ts). Internal: no owner-facing module card.
 */
export const webManifest: ModuleManifest = {
  id: WEB_MODULE_ID,
  name: 'Web',
  version: '0.1.0',
  description: "Opening links, searching the web, and the co-workers' own browser.",
  internal: true,
  toolNamespaces: [WEB_MODULE_ID, 'browser'],
  tools: [...WEB_TOOL_NAMES, ...BROWSER_TOOL_NAMES],
  permissions: { roles: ['owner', 'admin', 'member', 'agent'] },
}
