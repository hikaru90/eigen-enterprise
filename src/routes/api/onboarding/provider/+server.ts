import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq } from 'drizzle-orm'
import { getSafeErrorMessage } from '$lib/server/auth-form-errors'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { endpointModelIds } from '$lib/server/llm/endpoint-models'
import { assertEndpointHostAllowed } from '$lib/server/llm/llm-config-guard'
import { endpointPick } from '$lib/server/llm/slots'
import { saveProviderConfig } from '$lib/server/llm/save-provider-config'
import { parseProviderInput } from '$lib/server/onboarding/provider-input'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'

/**
 * Saves an own endpoint (same persistence path as Settings → AI provider → Advanced) and marks
 * first-run onboarding complete. The setup tour's own-key step posts an address and a key: the
 * endpoint must list an EU chat and embedding model before anything is saved. Scripted installs and
 * the browser tests also name the models. US providers are refused (llm-config-guard.ts).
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
    if (!parsed.config.modelChat) {
      // Refuse a US provider before the key is sent anywhere, then ask the endpoint what it serves.
      assertEndpointHostAllowed(parsed.config.baseUrl)
      const listed = await endpointModelIds(parsed.config)
      endpointPick('chat', listed)
      endpointPick('embedding', listed)
    }
    await saveProviderConfig({
      userId,
      provider: parsed.config.provider,
      baseUrl: parsed.config.baseUrl,
      apiKey: parsed.config.apiKey,
      // Not named: what is stored stays (save-provider-config.ts).
      modelChat: parsed.config.modelChat ?? undefined,
      modelEmbedding: parsed.config.modelEmbedding ?? undefined,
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
