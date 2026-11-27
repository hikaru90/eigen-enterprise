import { and, eq } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { llmActiveProvider, llmProviderConfig, userPreference, type BillingMode } from '$lib/server/db/schema'
import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import { companySwitch } from '$lib/server/llm/save-provider-config'
import type { LlmProviderKind } from '$lib/server/llm/types'

/**
 * Makes one of the person's SAVED providers (the endpoint, or one onboarding connected) the
 * active one and switches them to BYOK billing — the single path behind the agent's
 * settings.update. Fails loud when that provider is not saved. For the company owner this is
 * the company choosing its own key: "Use eigenInference" turns off (CB1).
 */
export async function setActiveLlmProvider(
  db: AppDatabase,
  userId: string,
  provider: LlmProviderKind,
): Promise<void> {
  const [saved] = await db
    .select({ provider: llmProviderConfig.provider })
    .from(llmProviderConfig)
    .where(and(eq(llmProviderConfig.userId, userId), eq(llmProviderConfig.provider, provider)))
    .limit(1)
  if (!saved) {
    throw new LlmNotConfiguredError(
      `No ${provider} credential is saved. Save an endpoint and key under Settings → AI provider → Advanced first.`,
    )
  }
  await db
    .insert(llmActiveProvider)
    .values({ userId, provider })
    .onConflictDoUpdate({
      target: llmActiveProvider.userId,
      set: { provider, updatedAt: new Date() },
    })
  await db
    .insert(userPreference)
    .values({ userId, billingMode: 'byok' as BillingMode })
    .onConflictDoUpdate({
      target: userPreference.userId,
      set: { billingMode: 'byok' as BillingMode, updatedAt: new Date() },
    })
  if ((await companySwitch.ownerId()) === userId) await companySwitch.useOwnKey(userId)
}
