import type { ModuleHubCatalog } from '../../../contracts/sdk/official/hub-kit'
import { CORE_API_VERSION } from '../../../contracts/core-api-version'
import { DEPRECATIONS } from '../../../contracts/deprecations'
import { CORE_API_LOCK } from './core-api-lock'

/**
 * What this core offers a module (contracts/core-api.lock.json, CORE_API_VERSION and DEPRECATIONS), in
 * the shape the module hub's `uses` check reads. The hub runs on eigenEnterprise Cloud; the core's
 * specs and the mock hub check modules against this. Pure.
 */
export function moduleHubCatalog(): ModuleHubCatalog {
  return {
    coreApi: CORE_API_VERSION,
    tools: new Set(CORE_API_LOCK.tools.map((t) => t.name)),
    events: new Set(CORE_API_LOCK.events.map((e) => e.type)),
    slots: new Set((CORE_API_LOCK.uiSlots as { name: string }[]).map((s) => s.name)),
    deprecated: new Set(DEPRECATIONS.map((d) => d.item)),
  }
}
