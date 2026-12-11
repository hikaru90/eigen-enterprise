import type { OfficialModuleManifest } from '../../contracts/sdk/official'
import { RECAP_MODULE_ID, RECAP_TOOL_NAMES } from './types'

/**
 * The daily recap (wish b91e73fa): needs no other module (it used to need the chat gateway, which
 * most servers do not run, so it could never be switched on). Seeded on once like the other system
 * plugins; Settings → Plugins switches it off for the company, recap.settings_set for one member.
 */
export const recapManifest: OfficialModuleManifest = {
  id: RECAP_MODULE_ID,
  name: 'Recap',
  version: '0.1.0',
  description: 'A short daily summary of what happened, sent to you each morning: in the bell and as a push.',
  tools: [...RECAP_TOOL_NAMES],
  system: true,
  permissions: { roles: ['admin', 'member'] },
}
