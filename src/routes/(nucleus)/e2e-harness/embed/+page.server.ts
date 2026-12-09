import type { PageServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'
import { loadEmbed } from '$lib/module-host/embed'

/**
 * Dev/e2e only (like the api/e2e/harness routes): a core page that places the hello fixture's
 * `hello.card` embed (plan/phase-module-releases.md §11), so the browser e2e proves core placement,
 * hydration, the embed's action and the host page's refresh. `hostLoads` counts this load's runs:
 * it goes up when the embed's action refreshes the host page.
 */
let hostLoads = 0

export const load: PageServerLoad = async (event) => {
  if (!e2eHarness) error(404, 'Not Found')
  hostLoads += 1
  return { hostLoads, card: await loadEmbed(event, 'hello.card') }
}
