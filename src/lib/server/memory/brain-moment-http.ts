import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'

/**
 * The HTTP face of a brain-moment tool failure (brain patterns / lightning questions): a refusal
 * names its constraint with its status; anything else (a failed model call after its attempts,
 * no credits) is 502 with a plain message and is logged — never canned content.
 */
const STATUS: Partial<Record<string, number>> = { data_not_found: 404, data_conflict: 409, invalid_input: 400, permission_denied: 403 }

export function brainMomentFailure(err: unknown, what: string): Response {
  if (err instanceof KernelError) return json({ error: err.message }, { status: STATUS[err.code] ?? 400 })
  console.error(`[brain] ${what} failed`, err instanceof Error ? err.message : String(err))
  return json({ error: `${what} could not be loaded right now. Try again.` }, { status: 502 })
}
