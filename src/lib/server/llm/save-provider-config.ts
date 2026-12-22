import { encryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import {
  llmProviderConfig,
  llmActiveProvider,
  userPreference,
  type BillingMode,
} from '$lib/server/db/schema'

/** 'endpoint', or the free-form id of a provider saved outside it. */
export type LlmProviderId = string

export type SaveProviderConfigInput = {
  userId: string
  provider: LlmProviderId
  baseUrl: string
  apiKey: string
  modelChat?: string | null
  modelEmbedding?: string | null
  /** Upsert llm_active_provider (default true). billingMode always flips to byok. */
  setActive?: boolean
}

function assertValidProvider(provider: string): asserts provider is LlmProviderId {
  // Provider ids are free-form text (llm_provider_config.provider): 'endpoint'
  // or an own id.
  if (!provider.trim()) {
    throw new Error('Invalid provider.')
  }
}

/**
 * Single persistence path for user-managed (BYOK) provider credentials. Used by both
 * Settings → LLM and POST /api/onboarding/provider — validation, tenant-encrypted key
 * storage, active-provider selection, and the billingMode → byok flip live here exactly
 * once. Throws plain Errors with user-safe messages; callers map them to their UX.
 */
export async function saveProviderConfig(input: SaveProviderConfigInput): Promise<void> {
  assertValidProvider(input.provider)
  const baseUrl = input.baseUrl.trim()
  const apiKey = input.apiKey.trim()
  if (!baseUrl) {
    throw new Error('Base URL is required.')
  }
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    throw new Error('Base URL must start with http:// or https://')
  }
  if (!URL.canParse(baseUrl)) {
    throw new Error(`The base URL is not a valid URL: ${baseUrl}`)
  }
  if (!apiKey) {
    throw new Error('API key is required.')
  }

  const db = getDb()
  const userId = input.userId
  const apiKeyEncrypted = await encryptTenantValue({
    userId,
    table: 'llm_provider_config',
    column: 'api_key',
    plaintext: apiKey,
  })

  const values = {
    userId,
    provider: input.provider,
    baseUrl: baseUrl.replace(/\/$/, ''),
    apiKey,
    apiKeyEncrypted,
    // An API key replaces whatever an old sign-in left on the row.
    authType: 'api_key',
    oauthAccessEncrypted: null,
    oauthRefreshEncrypted: null,
    oauthExpiresAt: null,
    oauthMeta: null,
    modelChat: input.modelChat?.trim() || null,
    modelEmbedding: input.modelEmbedding?.trim() || null,
  }

  // A field the caller did not send (undefined) keeps what is stored: Settings no longer sends
  // model fields (CB1: the company's slots pick the models), and re-saving a key must not wipe
  // the model an install's existing vectors were made with before its embedding is pinned.
  const keep = (['modelChat', 'modelEmbedding'] as const).filter(
    (field) => input[field] === undefined,
  )
  const set: Partial<typeof values> = { ...values }
  for (const field of keep) delete set[field]

  await db
    .insert(llmProviderConfig)
    .values(values)
    .onConflictDoUpdate({
      target: [llmProviderConfig.userId, llmProviderConfig.provider],
      set: { ...set, updatedAt: new Date() },
    })

  if (input.setActive !== false) {
    await db
      .insert(llmActiveProvider)
      .values({ userId, provider: input.provider })
      .onConflictDoUpdate({
        target: llmActiveProvider.userId,
        set: { provider: input.provider, updatedAt: new Date() },
      })
  }

  await db
    .insert(userPreference)
    .values({ userId, billingMode: 'byok' as BillingMode })
    .onConflictDoUpdate({
      target: userPreference.userId,
      set: { billingMode: 'byok' as BillingMode, updatedAt: new Date() },
    })

  // The company's key is the owner's (CB1): the owner connecting a key and making it active
  // is the company choosing its own key, so "Use eigenInference" turns off. A key another
  // person saves stays on their account and changes nothing for the company.
  if (input.setActive !== false && (await companySwitch.ownerId()) === userId) {
    await companySwitch.useOwnKey(userId)
  }
}

/** Seam for specs: who the company owner is, and turning the company onto its own key. */
export const companySwitch = {
  ownerId: async (): Promise<string | null> => (await import('./company-provider')).companyOwnerId(),
  useOwnKey: async (by: string): Promise<void> =>
    (await import('./company-ai')).companyAiStore().setUseEigenInference(false, by),
}
