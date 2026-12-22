import { eq } from 'drizzle-orm'
import { decryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { withDbUser } from '$lib/server/db'
import { llmProviderConfig, userPreference, type BillingMode } from '$lib/server/db/schema'
import { isRefusedEndpointHost } from '$lib/server/llm/llm-config-guard'

export async function isByokBilling(userId: string): Promise<boolean> {
  return withDbUser(userId, async (db) => {
    const [row] = await db
      .select({ billingMode: userPreference.billingMode })
      .from(userPreference)
      .where(eq(userPreference.userId, userId))
      .limit(1)

    return ((row?.billingMode ?? 'platform_credits') as BillingMode) === 'byok'
  })
}

/**
 * True when the user has at least one stored provider credential row the gateway would use (the
 * endpoint, or an onboarding provider). A row it refuses (byok-credentials.ts: the removed Copilot
 * sign-in, an OpenRouter endpoint) is no credential, so its owner is asked to connect a provider.
 */
export async function hasSavedByokLlmCredentials(userId: string): Promise<boolean> {
  return withDbUser(userId, async (db) => {
    const saved = await db
      .select({
        baseUrl: llmProviderConfig.baseUrl,
        apiKey: llmProviderConfig.apiKey,
        apiKeyEncrypted: llmProviderConfig.apiKeyEncrypted,
        authType: llmProviderConfig.authType,
      })
      .from(llmProviderConfig)
      .where(eq(llmProviderConfig.userId, userId))

    const rows = saved.filter((r) => r.authType !== 'oauth' && !isRefusedEndpointHost(r.baseUrl ?? ''))
    const keys = await Promise.all(
      rows.map((r) => {
        return r.apiKeyEncrypted
          ? decryptTenantValue({
              userId,
              table: 'llm_provider_config',
              column: 'api_key',
              ciphertext: r.apiKeyEncrypted,
            }).then((key) => Boolean(key.trim()))
          : Promise.resolve(Boolean(r.apiKey?.trim()))
      }),
    )
    return rows.some((r, idx) => Boolean(r.baseUrl?.trim() && keys[idx]))
  })
}
