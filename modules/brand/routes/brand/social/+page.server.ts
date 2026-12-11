import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { defaultSocialPostStore } from '../../../social/store'
import { defaultBrandStore } from '../../../store'

/**
 * /brand/social: the company's social posts (Contribute 6ff283ef). Any
 * signed-in member works on them. Graphics are drawn from the ACTIVE visual
 * set (none is a legit state: the tab says so); the active brand voices'
 * locales pick the caption language when there are several. ?post= opens one
 * (the assistant's tools link there). Store failures propagate loud.
 */
export const load = (async ({ locals, url, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const brand = defaultBrandStore()
  const [active, voices, posts] = await Promise.all([
    brand.findActiveVisualSet(),
    brand.listSets({ status: 'active' }),
    defaultSocialPostStore().list(),
  ])
  return {
    style: active ? { id: active.id, name: active.name, cssVars: active.cssVars, darkCssVars: active.darkCssVars } : null,
    activeLocales: voices.map((v) => v.locale).sort(),
    posts,
    selected: url.searchParams.get('post'),
  }
}) satisfies PageServerLoad
