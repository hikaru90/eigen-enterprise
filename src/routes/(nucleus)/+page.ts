import type { PageLoad } from './$types'
import { browser } from '$app/environment'
import { dashboardCache, dashboardOnScreen } from '$lib/dashboard/dashboard-cache.svelte'

/**
 * The dashboard's data through the browser's dashboard cache (lib/dashboard/dashboard-cache.svelte.ts):
 *
 * - the first page load brings it inline: kept;
 * - a visit from elsewhere in the app (or a hover preload of `/`) does not wait for it: the page shows
 *   what is kept (or its skeleton) at once and the cache reads it in the background when due;
 * - a reload of the data while the dashboard is open (an action's invalidateAll) reads it again and
 *   waits, so the page shows the result of what was just done, as before.
 *
 * The server keeps nothing: on the server this passes the server load's data through.
 */
export const load: PageLoad = async ({ data, parent }) => {
  if (!browser || !data.dashboardShown) return data
  const { user } = await parent()
  if (!user) return data
  if (data.dashboard) dashboardCache.seed(user.id, data.dashboard)
  else if (dashboardOnScreen.current) await dashboardCache.refresh(user.id)
  else void dashboardCache.ensure(user.id)
  return data
}
