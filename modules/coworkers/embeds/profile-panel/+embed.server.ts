import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'

/**
 * The `coworkers.profile-panel` embed: an AI co-worker's profile as a panel, for a host page that
 * shows co-workers' messages (Messages places it). The host names the co-worker in its own address,
 * `?coworker=<user id>`; without one nothing renders. The panel reads the co-worker and, for owner and
 * admins, its AI usage from GET /api/coworkers/[id]/profile (coworkers.get + settings.ai_usage_overview,
 * the person's own permissions), as the core's panel does. Closing it drops `coworker` from the address.
 */

/** A user id as the address carries it (structure only; the profile read refuses an unknown one). */
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/

export type ProfilePanelData = { coworkerId: string | null }

export const load: PageServerLoad = async ({ locals, url }) => {
  if (!locals.user) throw redirect(302, '/login')
  const raw = url.searchParams.get('coworker')
  return { coworkerId: raw !== null && USER_ID.test(raw) ? raw : null } satisfies ProfilePanelData
}
