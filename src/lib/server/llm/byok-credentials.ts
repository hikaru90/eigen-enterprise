import { and, eq } from 'drizzle-orm'
import { decryptTenantValue, encryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb, withDbUser } from '$lib/server/db'
import { llmActiveProvider, llmProviderConfig } from '$lib/server/db/schema'
import { env } from '$lib/server/env/private-env'
import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import { assertNotDockerPlaceholderBaseUrl } from '$lib/server/llm/llm-config-guard'
import { copilotChatBaseUrl, fetchCopilotAccessToken } from '$lib/server/llm/oauth/github-copilot'
import { BYOK_ENDPOINT_PROVIDER, type LlmProviderKind, type ResolvedLlmConfig } from '$lib/server/llm/types'

/**
 * Bring-your-own-key credentials (Settings → AI → Advanced): the provider rows saved on an
 * account (the company's are on the owner's account, see `company-provider.ts`), decrypted,
 * OAuth tokens rotated. Moved out of llm-client.ts unchanged for CB1, so the slot resolver
 * (`slots.ts`) and the gateway share one loader.
 */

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

    const authType = (loaded.authType ?? 'api_key') as 'api_key' | 'oauth'
    if (authType === 'oauth') {
      const access = loaded.oauthAccessEncrypted
        ? await decryptTenantValue({
            userId,
            table: 'llm_provider_config',
            column: 'oauth_access',
            ciphertext: loaded.oauthAccessEncrypted,
          })
        : ''
      const refresh = loaded.oauthRefreshEncrypted
        ? await decryptTenantValue({
            userId,
            table: 'llm_provider_config',
            column: 'oauth_refresh',
            ciphertext: loaded.oauthRefreshEncrypted,
          })
        : ''
      const expiresAtMs = loaded.oauthExpiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER

      // Rotating OAuth: re-exchange the long-lived token when expired and persist the
      // rotated access token. Non-expiring OAuth (OpenRouter key) passes through.
      if ((!access || Date.now() >= expiresAtMs) && refresh) {
        let rotated: {
          access: string
          refresh: string
          expiresAtMs: number
          meta?: Record<string, unknown> | null
        }
        if (provider === 'github_copilot') {
          const session = await fetchCopilotAccessToken(refresh)
          rotated = {
            access: session.access,
            refresh: session.refresh,
            expiresAtMs: session.expiresAtMs,
            meta: { availableModelIds: session.availableModelIds },
          }
        } else {
          rotated = { access, refresh, expiresAtMs: Number.MAX_SAFE_INTEGER, meta: null }
        }
        const oauthAccessEncrypted = await encryptTenantValue({
          userId,
          table: 'llm_provider_config',
          column: 'oauth_access',
          plaintext: rotated.access,
        })
        const oauthRefreshEncrypted =
          rotated.refresh === refresh
            ? (loaded.oauthRefreshEncrypted ?? null)
            : await encryptTenantValue({
                userId,
                table: 'llm_provider_config',
                column: 'oauth_refresh',
                plaintext: rotated.refresh,
              })
        await getDb()
          .update(llmProviderConfig)
          .set({
            oauthAccessEncrypted,
            oauthRefreshEncrypted,
            oauthExpiresAt: new Date(rotated.expiresAtMs),
            oauthMeta: rotated.meta ?? loaded.oauthMeta ?? null,
            updatedAt: new Date(),
          })
          .where(
            and(eq(llmProviderConfig.userId, userId), eq(llmProviderConfig.provider, provider)),
          )
        const baseUrl =
          provider === 'github_copilot'
            ? copilotChatBaseUrl(rotated.access)
            : (loaded.baseUrl?.replace(/\/$/, '') ?? '')
        return {
          provider,
          baseUrl,
          apiKey: rotated.access,
          modelChat: loaded.modelChat,
          modelEmbedding: loaded.modelEmbedding,
        }
      }

      if (!access) {
        throw new LlmNotConfiguredError(
          `${provider} credential needs to be renewed — connect it again under Settings → LLM.`,
        )
      }

      const baseUrl =
        provider === 'github_copilot'
          ? copilotChatBaseUrl(access)
          : loaded.baseUrl.replace(/\/$/, '')
      return {
        provider,
        baseUrl,
        apiKey: access,
        modelChat: loaded.modelChat,
        modelEmbedding: loaded.modelEmbedding,
      }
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
    return {
      provider,
      baseUrl: row.baseUrl.replace(/\/$/, ''),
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
