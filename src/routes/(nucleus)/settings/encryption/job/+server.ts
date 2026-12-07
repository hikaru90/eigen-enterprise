import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'
import { _encryptionDeps, _requireOwner } from '../+page.server'

/** GET: the move as ee records it. The page polls this while the app goes down and comes back. */
export const GET: RequestHandler = async ({ locals }) => {
  await _requireOwner(locals)
  try {
    return json({ job: (await _encryptionDeps.client().volume()).job })
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return json({ error: err.message }, { status: 503 })
    if (err instanceof SubstrateError) return json({ error: err.message }, { status: 502 })
    throw err
  }
}
