import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * The daily recap card in Settings → Account (wish b91e73fa): a UI client of the registry — GET is
 * recap.settings_get, PUT is recap.settings_set, both run as the signed-in person. The recap is an
 * official module: while the company has it switched off, both answer 409 module_inactive (the card
 * says so instead of a switch).
 */

/** Overridable in tests. */
export const _deps: { run: PersonRunner } = { run: personRun }

async function run(user: { id: string }, tool: string, input: unknown): Promise<Response> {
  try {
    return json(await _deps.run(user, tool, input))
  } catch (e) {
    if (e instanceof KernelError) {
      if (e.code === 'module_inactive') return json({ code: e.code, message: e.message }, { status: 409 })
      if (e.code === 'invalid_input') error(400, e.message)
      if (e.code === 'permission_denied') error(403, e.message)
    }
    throw e
  }
}

export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.user) error(401, 'Unauthorized')
  return run(locals.user, 'recap.settings_get', {})
}

export const PUT: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) error(401, 'Unauthorized')
  let body: unknown
  try {
    body = await request.json()
  } catch {
    error(400, 'Expected JSON body { enabled?: boolean, companyTimeZone?: string }')
  }
  return run(locals.user, 'recap.settings_set', body)
}
