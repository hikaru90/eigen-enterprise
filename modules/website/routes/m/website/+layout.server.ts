import { redirect } from '@sveltejs/kit'
import type { LayoutServerLoad } from 'eigen-sdk/official/ui/types'
import { websiteContext } from '../../../context'
import { WEBSITE_MODULE_ID } from '../../../manifest'

/**
 * The Website module page frame: its status pill comes from the same
 * activation the kernel gates the module's tools on (like Memory and Email).
 */
export const load = (async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  const active = (await websiteContext().activations.get(WEBSITE_MODULE_ID)) === true
  return { website: { active } }
}) satisfies LayoutServerLoad
