import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { isAdmin as isUserAdmin } from '../../auth'
import { emptyGuide } from '../../guide/progress'
import { liveDeciders, liveGuideStore } from '../../guide/tools'

/** /brand: the brand guideline (plan/phase-brand-process.md). Every member reads it; owner and admins write. */
export const load = (async ({ locals, parent, url }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  const user = locals.user
  if (!user) redirect(302, '/login')
  // The style picker lived here until the guideline took its place: its old links still lead to it.
  if (url.searchParams.has('style')) redirect(302, `/brand/style${url.search}`)
  const [guide, people, canEdit] = await Promise.all([(await liveGuideStore()).open(), liveDeciders(), isUserAdmin(user.id)])
  // ?step= opens one screen of the guideline; without it, the framework (its home).
  return { guide: guide ?? emptyGuide(), people, canEdit, me: user.id, step: url.searchParams.get('step') }
}) satisfies PageServerLoad
