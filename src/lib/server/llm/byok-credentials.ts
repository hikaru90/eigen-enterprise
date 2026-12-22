import { and, eq } from 'drizzle-orm'
import { decryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { withDbUser } from '$lib/server/db'
import { llmActiveProvider, llmProviderConfig } from '$lib/server/db/schema'
import { env } from '$lib/server/env/private-env'
import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import { assertEndpointHostAllowed, assertNotDockerPlaceholderBaseUrl } from '$lib/server/llm/llm-config-guard'
import { BYOK_ENDPOINT_PROVIDER, type LlmProviderKind, type ResolvedLlmConfig } from '$lib/server/llm/types'

/**
 * Bring-your-own-key credentials (Settings → AI → Advanced): the provider rows saved on an
 * account (the company's are on the owner's account, see `company-provider.ts`), decrypted.
 * Moved out of llm-client.ts unchanged for CB1, so the slot resolver
 * (`slots.ts`) and the gateway share one loader.
 */

/** The provider id the removed GitHub Copilot sign-in saved. */
const GITHUB_COPILOT_PROVIDER = 'github_copilot'

export const COPILOT_SIGN_IN_REMOVED =
  'The GitHub Copilot sign-in was removed: it processed data in the US. The owner turns on "Use eigenInference", or saves an endpoint and key under Settings → AI provider → Advanced.'

/**
 * Loads credentials for a specific LLM provider. DB rows take priority over environment variables.
 */
export async function loadLlmProviderConfig(
  userId: string,
  provider: LlmProviderKind,
): Promise<ResolvedLlmConfig> {
  const row = await withDbUser(userId, async (db) => {
    const [loaded] = await db
      .select()
      .from(llmProviderConfig)
      .where(and(eq(llmProviderConfig.userId, userId), eq(llmProviderConfig.provider, provider)))
      .limit(1)
    if (!loaded?.baseUrl) return null

    // The only sign-in there ever was: GitHub Copilot's (removed 2026-12-22, it ran in the US).
    if (loaded.authType === 'oauth' || provider === GITHUB_COPILOT_PROVIDER) {
      throw new LlmNotConfiguredError(COPILOT_SIGN_IN_REMOVED)
    }

    const apiKey = loaded.apiKeyEncrypted
      ? await decryptTenantValue({
          userId,
          table: 'llm_provider_config',
          column: 'api_key',
          ciphertext: loaded.apiKeyEncrypted,
        })
      : (loaded.apiKey ?? '')
    if (!apiKey.trim()) return null

    return { ...loaded, apiKey }
  })

  if (row?.baseUrl && row.apiKey) {
    const savedBaseUrl = row.baseUrl.replace(/\/$/, '')
    assertEndpointHostAllowed(savedBaseUrl)
    return {
      provider,
      baseUrl: savedBaseUrl,
      apiKey: row.apiKey,
      modelChat: row.modelChat?.trim() || null,
      modelEmbedding: row.modelEmbedding?.trim() || null,
    }
  }

  // A self-hosted install may set its endpoint in the environment instead of Settings.
  if (provider !== BYOK_ENDPOINT_PROVIDER) {
    throw new LlmNotConfiguredError(
      `No ${provider} credential is saved — connect it again, or save an endpoint and key under Settings → AI provider → Advanced.`,
    )
  }
  const baseUrl = env.LLM_BASE_URL?.trim()
  const apiKey = env.LLM_API_KEY?.trim()
  if (!baseUrl) {
    throw new LlmNotConfiguredError(
      'No endpoint configured: save an endpoint and key under Settings → AI provider → Advanced, or set LLM_BASE_URL in the environment',
    )
  }
  if (!apiKey) {
    throw new LlmNotConfiguredError(
      'No endpoint key configured: save an endpoint and key under Settings → AI provider → Advanced, or set LLM_API_KEY in the environment',
    )
  }
  const normalizedBaseUrl = baseUrl.replace(/\/$/, '')
  assertNotDockerPlaceholderBaseUrl(normalizedBaseUrl)
  assertEndpointHostAllowed(normalizedBaseUrl)
  return {
    provider: BYOK_ENDPOINT_PROVIDER,
    baseUrl: normalizedBaseUrl,
    apiKey,
    modelChat: null,
    modelEmbedding: null,
  }
}

/** Active provider row + DB/env credentials (the endpoint, unless onboarding saved another). */
export async function resolveActiveProviderLlmConfig(userId: string): Promise<ResolvedLlmConfig> {
  const [activeRow] = await withDbUser(userId, async (db) =>
    db.select().from(llmActiveProvider).where(eq(llmActiveProvider.userId, userId)).limit(1),
  )
  const provider = (activeRow?.provider ?? BYOK_ENDPOINT_PROVIDER) as LlmProviderKind
  return loadLlmProviderConfig(userId, provider)
}
