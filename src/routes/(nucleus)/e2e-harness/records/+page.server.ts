import type { PageServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'

/**
 * Dev/e2e only (like /e2e-harness/embed and the api/e2e/harness routes): the core's records UI
 * (src/lib/components/records: table, board, toolbar, record page) with made-up People, Companies and
 * Deals, for looking at it before a module uses it. 404 outside `vite dev` and the e2e harness build.
 */
export const load: PageServerLoad = () => {
  if (!e2eHarness) error(404, 'Not Found')
  return {}
}
