import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import { dashboardFor } from '$lib/server/overview/dashboard-for'

/**
 * The dashboard's data for the browser's dashboard cache (src/lib/dashboard/dashboard-cache.svelte.ts):
 * the same builder as the page's first load, read as the signed-in person. The browser keeps the answer,
 * shows it at once on the next visit and refreshes it from here in the background (and while idle).
 * Every part is a registry read or a store read the CLI and the agent reach through their own tools
 * (dashboard.inbox, dashboard.sections, dashboard.patterns, tasks.list, …).
 */

/** Overridable in tests. */
export const _deps: { run: PersonRunner } = { run: personRun }

export const GET: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) error(401, 'Unauthorized')
  // Per person, never shared: no proxy or browser HTTP cache keeps it (the app's own cache does).
  return json(await dashboardFor(event, user, _deps.run), { headers: { 'cache-control': 'private, no-store' } })
}
