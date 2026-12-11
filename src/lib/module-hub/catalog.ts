import type { ModuleHubCatalog } from '../../../contracts/sdk/official/hub-kit'
import { CORE_API_VERSION } from '../../../contracts/core-api-version'
import { DEPRECATIONS } from '../../../contracts/deprecations'
import { CORE_API_LOCK } from './core-api-lock'

/**
 * The running core's catalog for the module hub's `uses` check (modules/module-hub/checks.ts):
 * contracts/core-api.lock.json, CORE_API_VERSION and DEPRECATIONS, so a hub box always checks against
 * its own core. The host gives it to the module (moduleHubServices(ctx).catalog(),
 * src/lib/module-host/hub-services.ts); the core's specs and the mock hub use it directly. Pure.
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
