import type { ModuleManifest } from '$lib/kernel/modules'
import { BROWSER_TOOL_NAMES } from './browser/manifest'
import { REPO_TOOL_NAMES } from './repo/manifest'
import { ROADMAP_TOOL_NAMES } from './roadmap/manifest'
import { WEB_TOOL_NAMES } from './web/manifest'

export const ORCHESTRATOR_MODULE_ID = 'orchestrator'

/**
 * The agent's own machinery (plan/phase-platform.md step 1): repo hands
 * (namespace `repo`), the build log / roadmap (`roadmap`) and the web
 * (`web`: open a link, search — for people, co-workers and agents; `browser`: a co-worker's own real
 * browser, which a person can watch and sign in to). Internal: no owner-facing module card or page; the
 * tools stay available to the agent under their existing names.
 */
export const orchestratorManifest: ModuleManifest = {
  id: ORCHESTRATOR_MODULE_ID,
  name: 'Agent tools',
  version: '0.1.0',
  description: "The agent's own hands: repo worktrees and the build log.",
  internal: true,
  toolNamespaces: [ORCHESTRATOR_MODULE_ID, 'repo', 'roadmap', 'web', 'browser'],
  tools: [...REPO_TOOL_NAMES, ...ROADMAP_TOOL_NAMES, ...WEB_TOOL_NAMES, ...BROWSER_TOOL_NAMES],
  permissions: { roles: ['owner', 'admin', 'agent'] },
}
