import { PLATFORM_AI_ACTIVITY_PROVIDER } from '$lib/server/activity/gateway-providers'
import { env } from '$lib/server/env/private-env'
import { LlmNotConfiguredError } from './errors'
import { linkupSearch, type LinkupDeps } from './linkup'
import { PLATFORM_SEARCH_LINKUP_API_KEY_ENV, readPlatformSearchLinkupKey } from './platform-ai'

/**
 * Web search for the assistant and co-workers (wish 133f8e82): always Linkup, with the server's key
 * (PLATFORM_SEARCH_LINKUP_API_KEY, linkup.ts; owner decisions 2026-12-07 and 2026-12-22), whether
 * the company runs on eigenInference or on its own AI key. The key is never the company's own AI
 * key, so each search is an eigenInference row on the cost ledger (task `assistant.web_search`).
 * Without the server's key the call fails loud (LlmNotConfiguredError), never a silent empty result.
 */

export type WebSearchResult = { title: string; url: string; snippet: string }

export type WebSearchDeps = {
  /** The server's Linkup key (platform-ai.ts readPlatformSearchLinkupKey), or null. */
  linkupKey: () => string | null
  /** The spending checks before a search: the company's credit and monthly limit, the member's daily cap. */
  capCheck: (userId: string) => Promise<void>
  linkup: LinkupDeps
}

export const liveWebSearchDeps: WebSearchDeps = {
  linkupKey: () => readPlatformSearchLinkupKey(env as Record<string, string | undefined>),
  capCheck: async (userId) => {
    const [{ assertGatewayCallWithinMemberDailyCap }, { assertWithinCompanyMonthlyLimit, liveCompanyMonthlyLimitDeps }] = await Promise.all([
      import('./member-daily-cap'),
      import('./company-monthly-limit'),
    ])
    // A company on its own AI key is not limited for its own calls, but a search spends the
    // server's money, so the credit and the monthly limit hold for it there too.
    await assertWithinCompanyMonthlyLimit({
      ...liveCompanyMonthlyLimitDeps,
      read: async () => ({ ...(await liveCompanyMonthlyLimitDeps.read()), useEigenInference: true }),
    })
    await assertGatewayCallWithinMemberDailyCap(userId)
  },
  linkup: {
    fetch: (...args) => fetch(...args),
    now: () => Date.now(),
    logCall: async (userId, entry) => {
      const [{ logActivityCall }, { getDb }] = await Promise.all([import('$lib/server/activity/log-call'), import('$lib/server/db')])
      await logActivityCall(getDb(), userId, entry)
    },
  },
}

export const WEB_SEARCH_MAX_RESULTS = 10

export async function llmWebSearch(
  input: { userId: string; query: string; maxResults?: number },
  deps: WebSearchDeps = liveWebSearchDeps,
): Promise<{ answer: string; results: WebSearchResult[] }> {
  const query = input.query.trim()
  if (!query) throw new Error('A web search needs a query.')
  const maxResults = Math.min(Math.max(input.maxResults ?? 5, 1), WEB_SEARCH_MAX_RESULTS)
  const apiKey = deps.linkupKey()
  if (!apiKey) {
    throw new LlmNotConfiguredError(
      `Web search runs on Linkup, and this server has no Linkup key (${PLATFORM_SEARCH_LINKUP_API_KEY_ENV} is not set). On a hosted server the hosting connects it; on your own server, set the key in the server's environment.`,
    )
  }
  await deps.capCheck(input.userId)
  return linkupSearch({ userId: input.userId, apiKey, query, maxResults, provider: PLATFORM_AI_ACTIVITY_PROVIDER }, deps.linkup)
}
