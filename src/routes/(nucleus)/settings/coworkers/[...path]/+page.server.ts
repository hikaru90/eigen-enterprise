import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { movedHref } from '$lib/shell/moved'

/**
 * Settings → Co-workers left the Company menu (Contribute 32b03bf4, 2026-12-02): the main
 * menu's AI Co-workers page (/coworkers) is the one place to see and manage them; old links keep working.
 */
export const load: PageServerLoad = ({ params, url }) => {
  redirect(308, movedHref('/coworkers', params.path, url.search))
}
