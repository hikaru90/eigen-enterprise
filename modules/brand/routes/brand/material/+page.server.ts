import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { defaultBrandStore } from '../../../store'

/**
 * /brand/material: brand material (flyer, banner, poster, merch) drawn from the ACTIVE visual set.
 * Any signed-in member may view it (read-only). No active set is a legit
 * state — the page shows its "choose a style first" empty state; any store
 * failure propagates loud.
 */
export const load = (async ({ locals, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const active = await defaultBrandStore().findActiveVisualSet()
  return {
    style: active
      ? {
          id: active.id,
          name: active.name,
          cssVars: active.cssVars,
          darkCssVars: active.darkCssVars,
        }
      : null,
  }
}) satisfies PageServerLoad
