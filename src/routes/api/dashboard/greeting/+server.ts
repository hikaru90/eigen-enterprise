import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { greetingInputSchema } from '$lib/kernel/greeting-tools'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * The line under the dashboard greeting for the signed-in person (the dashboard fetches it after
 * the page is in, so a model call never blocks a page load): a thin client of dashboard.greeting.
 * GET /api/dashboard/greeting?part=morning&day=2026-12-20 → { status: 'written', line, writtenAt } | { status: 'no_ai' }.
 */

/** Overridable in tests. */
export const _deps: { run: PersonRunner } = { run: personRun }

/** A tool refusal keeps its own status; the AI failing to write the line is the upstream's failure (502). */
function statusOf(err: KernelError): number {
  if (err.code === 'invalid_output') return 502
  return err.toProblemJson().status
}

export const GET: RequestHandler = async ({ locals, url }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  const input = greetingInputSchema.safeParse({ part: url.searchParams.get('part'), day: url.searchParams.get('day') })
  if (!input.success) {
    return json({ error: `Send part (morning, afternoon or evening) and day (YYYY-MM-DD): ${input.error.issues.map((i) => i.message).join('; ')}` }, { status: 400 })
  }
  try {
    // Per person, never shared: no proxy or browser HTTP cache keeps it.
    return json(await _deps.run(user, 'dashboard.greeting', input.data), { headers: { 'cache-control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof KernelError) return json({ error: err.message }, { status: statusOf(err) })
    throw err
  }
}
