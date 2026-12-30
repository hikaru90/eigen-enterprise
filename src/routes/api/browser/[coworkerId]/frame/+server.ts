import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { browserError, isClosed } from '$lib/server/coworker-browser/access'
import { liveView, liveViewDeps, type LiveViewDeps } from '$lib/server/coworker-browser/live-view'

/**
 * GET ?after=<seq>: the next picture of a co-worker's browser (waits up to 10 s for a change). Only for
 * who may oversee it, and while a person has control only for that person.
 */

/** Overridable in tests. */
export const _deps: LiveViewDeps = { ...liveViewDeps }

export type LivePicture =
  | { state: 'open'; seq: number; image: string | null; url: string; controlledBy: string | null }
  | { state: 'closed' }
  | { state: 'held' }

const answer = (picture: LivePicture) => json(picture, { headers: { 'cache-control': 'no-store' } })

export const GET: RequestHandler = async ({ locals, params, url }) => {
  if (!locals.user) error(401, 'Unauthorized')
  const after = Number(url.searchParams.get('after') ?? '0')
  if (!Number.isSafeInteger(after) || after < 0) error(400, 'Expected ?after=<number>')
  try {
    const ee = await liveView(_deps, locals.user.id, params.coworkerId)
    const frame = await ee.browserOp<{ seq: number; image: string | null; url: string; controlledBy: string | null }>(params.coworkerId, 'frame', { person: locals.user.id, after })
    return answer({ state: 'open', ...frame })
  } catch (err) {
    if (isClosed(err)) return answer({ state: 'closed' })
    const known = browserError(err)
    if (known instanceof KernelError) {
      if (known.code === 'run_in_progress') return answer({ state: 'held' })
      if (known.code === 'permission_denied') error(403, known.message)
      error(known.code === 'not_configured' ? 503 : 502, known.message)
    }
    throw err
  }
}
