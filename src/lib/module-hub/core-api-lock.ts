import lock from '../../../contracts/core-api.lock.json'

/**
 * The running core's contracts/core-api.lock.json, for the module hub's `uses`
 * check (modules/module-hub/checks.ts, through src/lib/module-hub/catalog.ts and the
 * host's moduleHubServices): the hub offers what the core it runs on locks — read
 * by the core, not bundled into the module, so a hub box always checks against its own core.
 */
export const CORE_API_LOCK = lock
