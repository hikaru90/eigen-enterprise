import type { GreetingPort } from '$lib/kernel/greeting-tools'
import { eq } from 'drizzle-orm'
import { appKernel } from '$lib/server/boot'
import { getDb } from '$lib/server/db'
import { userPreference } from '$lib/server/db/schema'
import { greetingFor, type GreetingDeps, type KeptGreeting } from './greeting'

/**
 * Production wiring of dashboard.greeting: the dashboard's provider check, the person's
 * user_preference row as the keep (0297), the app kernel's registry as the caller, the person's
 * UI language, and the gateway on the company provider in the person's own session (usage and
 * the daily cap are theirs; task brain.dashboard_greeting in AI usage).
 */
export const liveGreetingDeps: GreetingDeps = {
  now: () => new Date(),
  providerReady: async () => (await import('$lib/server/llm/provider-ready')).isCompanyProviderReady(),
  kept: async (userId) => {
    const [row] = await getDb()
      .select({ lines: userPreference.dashboardGreetings })
      .from(userPreference)
      .where(eq(userPreference.userId, userId))
      .limit(1)
    return (row?.lines ?? []) as KeptGreeting[]
  },
  keep: async (userId, lines) => {
    await getDb()
      .insert(userPreference)
      .values({ userId, dashboardGreetings: lines })
      .onConflictDoUpdate({ target: userPreference.userId, set: { dashboardGreetings: lines, updatedAt: new Date() } })
  },
  run: async (ctx, tool, input) => (await appKernel()).registry.execute(tool, input, ctx),
  language: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
  write: async (userId, messages) => {
    const [{ llmChatCompletion }, { onCompanyProvider }, { withDbUser }, { extractChatContent }, { stripMarkdownJsonFences }] = await Promise.all([
      import('$lib/server/llm/llm-client'),
      import('$lib/server/llm/company-provider'),
      import('$lib/server/db'),
      import('$lib/server/ontology/llm-json'),
      import('$lib/server/memory/llm-json-content'),
    ])
    const response = await onCompanyProvider(() =>
      withDbUser(userId, () =>
        llmChatCompletion({ userId, messages, temperature: 0.6, task: 'brain.dashboard_greeting', responseFormat: 'json_object' }),
      ),
    )
    return stripMarkdownJsonFences(extractChatContent(response))
  },
}

/** The live port behind dashboard.greeting. */
export const liveGreetingPort: GreetingPort = {
  greeting: (ctx, input) => greetingFor(liveGreetingDeps, ctx, input),
}
