import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { browserError } from '$lib/server/coworker-browser/access'
import { liveView, liveViewDeps, type LiveViewDeps } from '$lib/server/coworker-browser/live-view'

/**
 * POST { events }: mouse and keys of the person in control of a co-worker's browser. ee refuses them from
 * anyone else. A password may be in there: the body goes to ee and nowhere else, and no answer repeats it.
 */

/** Overridable in tests. */
export const _deps: LiveViewDeps = { ...liveViewDeps }

export const POST: RequestHandler = async ({ locals, params, request }) => {
  if (!locals.user) error(401, 'Unauthorized')
  // An HTML form on another site can post only the simple content types.
  if (!request.headers.get('content-type')?.startsWith('application/json')) error(415, 'Expected JSON')
  const body = (await request.json().catch(() => null)) as { events?: unknown } | null
  if (!Array.isArray(body?.events)) error(400, 'Expected { events: [...] }')
  try {
    const ee = await liveView(_deps, locals.user.id, params.coworkerId)
    await ee.browserOp(params.coworkerId, 'input', { person: locals.user.id, events: body.events })
    return json({ ok: true })
  } catch (err) {
    const known = browserError(err)
    if (known instanceof KernelError) error(known.code === 'permission_denied' ? 403 : known.code === 'run_in_progress' ? 409 : 400, known.message)
    // Only that it failed: whatever broke may carry the input.
    error(502, 'The browser did not take that input')
  }
}
