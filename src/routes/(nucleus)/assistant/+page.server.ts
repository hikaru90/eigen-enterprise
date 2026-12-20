import type { PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { runViewAccess } from '$lib/server/agent-runs/access'
import { agentRunsSource } from '$lib/server/agent-runs/source'
import { refuseSwitchedOffPage } from '$lib/server/plugins/page-guard'
import { countKnownDecisions } from '$lib/server/memory/known-decisions'

/**
 * /assistant (D8, polish P-1): the assistant's conversations (durable runs), newest activity first,
 * and how many decisions the member's own Memory knows ("Your Brain knows N decisions").
 */
export const load: PageServerLoad = async ({ locals, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  // A switched-off plugin's page: the switched-off page in the shell, before any of its data loads.
  refuseSwitchedOffPage(locals)
  const access = await runViewAccess(locals.user)
  if (!access.ok) {
    if (access.status === 401) throw redirect(302, '/login')
    throw error(access.status, access.error)
  }
  return {
    runs: await agentRunsSource().list(access.userId),
    knownDecisions: await countKnownDecisions(access.userId),
  }
}
