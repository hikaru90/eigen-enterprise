import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { loadEmbed } from '$lib/module-host/embed'

/**
 * /contribute ("Make a wish"): the board of improvements people proposed from the top bar —
 * Requested, In progress, Shipped — with their votes. The board itself is the Make a wish module's
 * embed (contribute.board, plan/phase-module-releases.md §11): this URL stays a core page because
 * /contribute/modules under it is the module hub's mount. The header (the company's name in its
 * info) is the core's; the embed is null (nothing renders) while the module is not loaded.
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  const { foundingCompanyName } = await import('$lib/server/overview/sources')
  const [companyName, board] = await Promise.all([foundingCompanyName(), loadEmbed(event, 'contribute.board')])
  return { companyName, board }
}
