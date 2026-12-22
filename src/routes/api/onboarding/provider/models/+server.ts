import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { getSafeErrorMessage } from '$lib/server/auth-form-errors'
import { offerOwnProvider } from '$lib/server/llm/company-ai-settings'
import { companyOwnerId } from '$lib/server/llm/company-provider'
import { parseOwnProviderInput } from '$lib/server/onboarding/provider-input'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'

/** The setup's own key, first half: the models a provider offers for each category. Saves nothing. */
export const POST: RequestHandler = async (event) => {
  if (!event.locals.user) return json({ error: 'You must be signed in.' }, { status: 401 })
  if (!isByokUiEnabled()) return json({ error: 'Bring your own key is not available on this deployment.' }, { status: 403 })
  if ((await companyOwnerId()) !== event.locals.user.id) {
    return json({ error: 'Only the owner connects the company’s AI key.' }, { status: 403 })
  }
  const own = parseOwnProviderInput(await event.request.json().catch(() => null))
  if ('error' in own) return json({ error: own.error }, { status: 400 })
  try {
    return json(await offerOwnProvider(own.endpoint))
  } catch (error) {
    return json({ error: getSafeErrorMessage(error, 'The provider’s models could not be read.') }, { status: 400 })
  }
}
