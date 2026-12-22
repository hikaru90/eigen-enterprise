import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { parseDateInput } from '$lib/kernel/date-tools'
import { m } from '$lib/paraglide/messages.js'
import { getUserRole } from '$lib/server/auth/user-role'
import { errorReport } from '$lib/server/errors/report'
import { personRun } from '$lib/server/org/person-run'

/** The yellow box in the date field: a client of `dates.parse`, run as the signed-in person. */
export const POST: RequestHandler = async ({ locals, request }) => {
  const about = { attempted: 'Reading a date from a description', tool: 'dates.parse' }
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await getUserRole(locals.user.id))) return json({ error: 'Only members of this company can use this.' }, { status: 403 })
  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch (err) {
    return json(errorReport(err, about), { status: 400 })
  }
  const parsed = parseDateInput.safeParse({ text: body?.text, time_zone: body?.timeZone, with_time: body?.withTime })
  if (!parsed.success) return json(errorReport(parsed.error, about), { status: 400 })
  try {
    return json(await personRun<{ day: string | null; time: string | null }>({ id: locals.user.id }, 'dates.parse', parsed.data))
  } catch (err) {
    console.error('[dates.parse] failed', err instanceof Error ? err.message : String(err))
    return json(errorReport(err, { ...about, plain: () => m.date_field_failed() }), { status: 502 })
  }
}
