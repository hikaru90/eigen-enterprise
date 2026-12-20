import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * The sidebar's numbers and marks for the signed-in person, re-read when their tab comes back
 * (the layout load streams them on every navigation): a thin client of shell.attention.
 * GET /api/shell/attention → { counts, attention, failed }.
 */

/** Overridable in tests. */
export const _deps: { run: PersonRunner } = { run: personRun }

export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  try {
    // Per person, never shared: no proxy or browser HTTP cache keeps it.
    return json(await _deps.run(user, 'shell.attention', {}), { headers: { 'cache-control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof KernelError) return json({ error: err.message }, { status: err.toProblemJson().status })
    throw err
  }
}
