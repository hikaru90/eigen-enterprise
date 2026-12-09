import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { aiCredit } from '$lib/server/ai-credit'
import { getUserRole, isAdminRole } from '$lib/server/auth/user-role'
import { currentPlan } from '$lib/server/plan'

/** The company's prepaid AI credit, asked from the hosting now (after confirming a payment on Stripe's page). Owner and admins. */
export const GET: RequestHandler = async ({ locals }) => {
  const role = locals.user ? await getUserRole(locals.user.id) : null
  if (!role || !isAdminRole(role)) return json({ error: 'forbidden' }, { status: locals.user ? 403 : 401 })
  if (!currentPlan()) return json({ credit: null })
  await aiCredit.refresh()
  return json({ credit: await aiCredit.current() }, { headers: { 'cache-control': 'no-store' } })
}

const order = z.object({ euros: z.number().int().positive(), requestId: z.uuid() }).strict()

/** Buys credit with the card on file. Owner only, and only a person: no tool does this. */
export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 })
  if ((await getUserRole(locals.user.id)) !== 'owner') return json({ error: 'owner_only' }, { status: 403 })
  const parsed = order.safeParse(await request.json().catch(() => null))
  if (!parsed.success || !currentPlan()) return json({ error: 'invalid' }, { status: 400 })
  return json(await aiCredit.buy({ ...parsed.data, confirmedBy: locals.user.email }), { headers: { 'cache-control': 'no-store' } })
}
