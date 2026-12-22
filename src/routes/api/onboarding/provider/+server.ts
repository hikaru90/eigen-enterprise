import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq } from 'drizzle-orm'
import { getSafeErrorMessage } from '$lib/server/auth-form-errors'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { setUpOwnProvider } from '$lib/server/llm/company-ai-settings'
import { companyOwnerId } from '$lib/server/llm/company-provider'
import { saveProviderConfig } from '$lib/server/llm/save-provider-config'
import { parseOwnProviderInput, parseProviderInput } from '$lib/server/onboarding/provider-input'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'

/**
 * Saves an own endpoint (same persistence path as Settings → AI provider → Advanced) and marks
 * first-run onboarding complete. The setup tour's own-key step posts an address, a key and
 * a model for every category (`models`): provider and models are the company's choice. Scripted
 * installs and the browser tests name a chat and an embedding model instead.
 */
export const POST: RequestHandler = async (event) => {
  if (!event.locals.user) {
    return json({ error: 'You must be signed in.' }, { status: 401 })
  }
  if (!isByokUiEnabled()) {
    return json(
      { error: 'Bring your own key is not available on this deployment.' },
      { status: 403 },
    )
  }

  const body = await event.request.json().catch(() => null)
  const userId = event.locals.user.id
  if (body !== null && typeof body === 'object' && 'models' in body) {
    const own = parseOwnProviderInput(body)
    if ('error' in own) return json({ error: own.error }, { status: 400 })
    if ((await companyOwnerId()) !== userId) return json({ error: 'Only the owner connects the company’s AI key.' }, { status: 403 })
    try {
      await setUpOwnProvider({ ...own.endpoint, models: own.models!, voice: own.voice }, userId)
      await authDb.update(user).set({ onboardingCompleted: true }).where(eq(user.id, userId))
    } catch (error) {
      return json({ error: getSafeErrorMessage(error, 'Unable to save provider configuration.') }, { status: 400 })
    }
    return json({ ok: true })
  }
  const parsed = parseProviderInput(body)
  if ('error' in parsed) {
    return json({ error: parsed.error }, { status: 400 })
  }

  try {
    await saveProviderConfig({
      userId,
      provider: parsed.config.provider,
      baseUrl: parsed.config.baseUrl,
      apiKey: parsed.config.apiKey,
      modelChat: parsed.config.modelChat,
      modelEmbedding: parsed.config.modelEmbedding,
      setActive: true,
    })
    await authDb.update(user).set({ onboardingCompleted: true }).where(eq(user.id, userId))
  } catch (error) {
    return json({ error: getSafeErrorMessage(error, 'Unable to save provider configuration.') }, {
      status: 400,
    })
  }

  return json({ ok: true })
}
