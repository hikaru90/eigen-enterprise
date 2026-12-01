import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { splitDisplayName } from '$lib/server/auth-user-name'
import { getDb } from '$lib/server/db'
import {
  memberFirstRunState,
  memberWelcomeTurn,
  seedMemberWelcomeTurn,
} from '$lib/server/onboarding/member-first-run'
import { completeWelcomeOnboarding } from '$lib/server/onboarding/welcome'
import { foundingCompanyName } from '$lib/server/overview/sources'

/**
 * Ends the member first-run (plan/member-first-run.md) — finished or skipped,
 * the same: never again. With a working provider the company brain's fixed
 * welcome (no LLM call) is seeded as the first turn of the member's chat and
 * the handoff goes there; without one there is no brain to talk to, so it goes
 * to Messages. The owner's tour ends at POST /api/onboarding/welcome instead.
 * Calling it again after the first time seeds nothing and only says where to go.
 */
export const POST: RequestHandler = async (event) => {
  const account = event.locals.user
  if (!account) return json({ error: 'You must be signed in.' }, { status: 401 })

  const state = await memberFirstRunState({ id: account.id, email: account.email ?? '' })
  const handoff = state.providerReady ? ('brain' as const) : ('messages' as const)
  if (!state.pending) return json({ ok: true, handoff })

  if (handoff === 'brain') {
    const firstName = account.firstName?.trim() || splitDisplayName(account.name ?? '').firstName || null
    await seedMemberWelcomeTurn(getDb(), account.id, memberWelcomeTurn(firstName, await foundingCompanyName()))
  }
  await completeWelcomeOnboarding(account.id)
  return json({ ok: true, handoff })
}
