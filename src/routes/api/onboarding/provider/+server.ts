import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq } from 'drizzle-orm'
import { getSafeErrorMessage } from '$lib/server/auth-form-errors'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { saveProviderConfig } from '$lib/server/llm/save-provider-config'
import { parseProviderInput } from '$lib/server/onboarding/provider-input'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'

/**
 * Saves an own endpoint (same persistence path as Settings → AI provider → Advanced) and marks
 * first-run onboarding complete. The setup tour has no provider step (owner, 2026-12-22); scripted
 * installs and the browser tests use this. US providers are refused (llm-config-guard.ts).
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
  const parsed = parseProviderInput(body)
  if ('error' in parsed) {
    return json({ error: parsed.error }, { status: 400 })
  }

  const userId = event.locals.user.id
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
