import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { dbAppearance } from '$lib/server/members/appearance'

/**
 * The theme switch keeps the person's light / dark / system choice with the
 * account (wish 95027aca): the UI client of members.set_my_appearance (same
 * store, same closed set), so the co-worker sets the same thing.
 */
const body = z.object({ theme: z.enum(['light', 'dark', 'system']) }).strict()

export const PUT: RequestHandler = async (event) => {
  if (!event.locals.user) return json({ error: 'You must be signed in.' }, { status: 401 })
  let raw: unknown
  try {
    raw = await event.request.json()
  } catch {
    return json({ error: 'Request body must be JSON.' }, { status: 400 })
  }
  const parsed = body.safeParse(raw)
  if (!parsed.success) return json({ error: 'Theme must be light, dark or system.' }, { status: 400 })
  await dbAppearance.set(event.locals.user.id, parsed.data.theme)
  return json({ appearance: { theme: parsed.data.theme } })
}
