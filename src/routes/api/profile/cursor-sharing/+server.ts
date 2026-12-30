import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { cursorSharing } from '$lib/server/presence/cursor-sharing'

/**
 * "Disable mouse movement sharing" in the person's menu at the foot of the
 * sidebar: the UI client of members.set_my_cursor_sharing (same store).
 */
const body = z.object({ shared: z.boolean() }).strict()

export const PUT: RequestHandler = async (event) => {
  if (!event.locals.user) return json({ error: 'You must be signed in.' }, { status: 401 })
  let raw: unknown
  try {
    raw = await event.request.json()
  } catch {
    return json({ error: 'Request body must be JSON.' }, { status: 400 })
  }
  const parsed = body.safeParse(raw)
  if (!parsed.success) return json({ error: 'Expected { shared: true | false }.' }, { status: 400 })
  await (await cursorSharing()).set(event.locals.user.id, parsed.data.shared)
  return json({ cursor: { shared: parsed.data.shared } })
}
