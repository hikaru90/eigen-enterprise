import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { brainMomentFailure } from '$lib/server/memory/brain-moment-http'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Lightning questions for the signed-in person (the card on the brain page, Projects and the
 * dashboard): GET is memory.lightning_next, POST { cardId, answer } is memory.lightning_answer —
 * both run through the registry as the person; the answer's response is the next card.
 */
export const _lightningDeps: { run: PersonRunner } = { run: personRun }

export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  try {
    return json(await _lightningDeps.run(user, 'memory.lightning_next', {}))
  } catch (err) {
    return brainMomentFailure(err, 'Lightning questions')
  }
}

export const POST: RequestHandler = async ({ locals, request }) => {
  const user = locals.user
  if (!user) error(401, 'You must be signed in.')
  const body = (await request.json().catch(() => null)) as { cardId?: unknown; answer?: unknown } | null
  if (!body || typeof body.cardId !== 'string' || typeof body.answer !== 'string') {
    return json({ error: 'Send { cardId, answer }.' }, { status: 400 })
  }
  try {
    return json(await _lightningDeps.run(user, 'memory.lightning_answer', { card_id: body.cardId, answer: body.answer }))
  } catch (err) {
    return brainMomentFailure(err, 'Lightning questions')
  }
}
