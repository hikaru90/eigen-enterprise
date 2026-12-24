import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'

/**
 * The page of the company's own modules is part of Settings → Modules (2026-12-24): links already sent out
 * land there. That page checks who may open it.
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  redirect(308, '/settings/modules')
}
