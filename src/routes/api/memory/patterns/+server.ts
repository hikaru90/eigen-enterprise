import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { brainMomentFailure } from '$lib/server/memory/brain-moment-http'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Brain patterns for the signed-in person (the brain page and the dashboard fetch this on mount,
 * so the day's one judge call never blocks a page load): a thin client of memory.patterns.
 */
export const _brainPatternsDeps: { run: PersonRunner } = { run: personRun }

export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  try {
    return json(await _brainPatternsDeps.run(user, 'memory.patterns', {}))
  } catch (err) {
    return brainMomentFailure(err, 'Brain patterns')
  }
}
