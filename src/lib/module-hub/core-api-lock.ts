import lock from '../../../contracts/core-api.lock.json'

/**
 * The running core's contracts/core-api.lock.json, for the module hub's `uses`
 * check (modules/module-hub/checks.ts): the hub offers what the core it runs
 * on locks. Read from the core (a host-surface specifier), not bundled into
 * the module, so a hub box always checks against its own core.
 */
export const CORE_API_LOCK = lock
