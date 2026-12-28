import type { PageLoad } from './$types'
import { browser } from '$app/environment'
import { dashboardCache, dashboardOnScreen } from '$lib/dashboard/dashboard-cache.svelte'
import { dashboardReads, greetingAt } from '$lib/dashboard/dashboard-reads.svelte'

/**
 * The dashboard's data through the browser's dashboard cache (lib/dashboard/dashboard-cache.svelte.ts):
 *
 * - the first page load brings it inline: kept;
 * - a visit from elsewhere in the app (or a hover preload of `/`) with a dashboard kept does not wait:
 *   the page shows what is kept at once and the cache reads it again in the background when due;
 * - a visit with nothing kept yet (the tab opened on another page and the idle prefetch has not run)
 *   waits for the read, like any page waits for its data (the loading bar shows after 200 ms; a hover
 *   preload has usually done it before the click) — so the page comes in whole, never a skeleton
 *   that the dashboard then replaces (owner wish 2026-12-21: no pop-ins, no layout shifts);
 * - a reload of the data while the dashboard is open (an action's invalidateAll) reads it again and
 *   waits, so the page shows the result of what was just done, as before.
 *
 * Once the dashboard is known, its own reads (the greeting line, the brain's tile) are warmed too
 * (lib/dashboard/dashboard-reads.svelte.ts). The first page load brings what is already written along
 * (dashboard.ready), so the server's render has it too; only what the AI has yet to write is read after mount.
 *
 * The server keeps nothing: on the server this passes the server load's data through.
 */
export const load: PageLoad = async ({ data, parent }) => {
  if (!browser || !data.dashboardShown) return data
  const { user } = await parent()
  if (!user) return data
  if (data.dashboard) {
    dashboardCache.seed(user.id, data.dashboard)
    dashboardReads.of(user.id).seed(data.dashboard.ready)
    return data
  }
  if (dashboardOnScreen.current) await dashboardCache.refresh(user.id)
  else if (!dashboardCache.holds(user.id)) await dashboardCache.ensure(user.id)
  else void dashboardCache.ensure(user.id)
  if (dashboardCache.holds(user.id) && dashboardCache.value)
    dashboardReads.of(user.id).warm(dashboardCache.value, { greeting: !data.providerMissing, at: greetingAt(new Date()) })
  return data
}
