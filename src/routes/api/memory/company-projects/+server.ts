import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { brainMomentFailure } from '$lib/server/memory/brain-moment-http'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * The company's projects as the signed-in person may see them (the dashboard's Projects tile fetches
 * this on mount, so it never holds up the dashboard's load): a thin client of memory.company_projects.
 */
export const _companyProjectsDeps: { run: PersonRunner } = { run: personRun }

export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  try {
    return json(await _companyProjectsDeps.run(user, 'memory.company_projects', {}))
  } catch (err) {
    return brainMomentFailure(err, 'Company projects')
  }
}
