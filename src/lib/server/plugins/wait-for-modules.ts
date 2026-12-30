import type { Handle } from '@sveltejs/kit'
import { building } from '$app/environment'
import { officialModulesReady } from '$lib/module-host/mount-table'

/** ee's release gate: it says "still loading" itself and must never wait. */
const HEALTH_PATH = '/api/health'

/**
 * A signed-in request that arrives while the official modules load (the first seconds after a
 * restart, when no other release serves) waits for them: the shell and most pages read modules'
 * ports (Messages' unread count, Drive's files), which would answer port_unavailable, a 500.
 * Signed-out pages (sign-in) need no module and are answered at once.
 */
export const waitForModules: Handle = async ({ event, resolve }) => {
  if (!building && event.locals.user && event.url.pathname !== HEALTH_PATH) await officialModulesReady()
  return resolve(event)
}
