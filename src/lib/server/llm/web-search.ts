import type { ChatMessage } from './llm-client'
import type { SlotTarget } from './slots'
import { PLATFORM_AI_ACTIVITY_PROVIDER } from '$lib/server/activity/gateway-providers'
import { env } from '$lib/server/env/private-env'
import { LlmNotConfiguredError } from './errors'
import { linkupSearch, type LinkupDeps } from './linkup'
import { PLATFORM_AI_PROVIDER, PLATFORM_SEARCH_LINKUP_API_KEY_ENV, readPlatformSearchLinkupKey } from './platform-ai'

/**
 * Web search for the assistant and co-workers (wish 133f8e82), through the gateway: OpenRouter's
 * web plugin (`plugins: [{ id: 'web' }]`) on the company's chat model, so the search's price comes
 * back in the call's `usage.cost` and lands on the cost ledger (task `assistant.web_search`).
 * eigenInference on Opper (no web search there) searches with the hosting's Linkup key
 * (PLATFORM_SEARCH_LINKUP_API_KEY, linkup.ts; owner decision 2026-12-07), billed as an
 * eigenInference row on the ledger. Without that key, and on providers outside the pool, the call
 * fails loud (LlmNotConfiguredError), naming what to switch on, never a silent empty result.
 */

export type WebSearchResult = { title: string; url: string; snippet: string }

export type WebSearchDeps = {
  resolveChat: (userId: string) => Promise<SlotTarget>
  complete: (input: {
    userId: string
    messages: ChatMessage[]
    maxTokens?: number
    temperature?: number
    task: 'assistant.web_search'
    plugins: unknown[]
  }) => Promise<unknown>
  /** The hosting's Linkup key (platform-ai.ts readPlatformSearchLinkupKey), or null. */
  linkupKey: () => string | null
  /** The member's daily AI cap, checked before a Linkup search (the gateway's complete checks its own). */
  capCheck: (userId: string) => Promise<void>
  linkup: LinkupDeps
}

/** Live calls run on the company's provider (company-provider.ts), whoever the caller is. */
async function onCompany<T>(fn: () => Promise<T>): Promise<T> {
  const { onCompanyProvider } = await import('./company-provider')
  return onCompanyProvider(fn)
}

export const liveWebSearchDeps: WebSearchDeps = {
  resolveChat: (userId) => onCompany(async () => (await import('./slots')).resolveSlot('chat', userId)),
  complete: (input) => onCompany(async () => (await import('./llm-client')).llmChatCompletion(input)),
  linkupKey: () => readPlatformSearchLinkupKey(env as Record<string, string | undefined>),
  capCheck: async (userId) => (await import('./member-daily-cap')).assertGatewayCallWithinMemberDailyCap(userId),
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

const SEARCH_INSTRUCTIONS =
  'Search the web for the query. Answer in a few sentences from the results only, and cite each source you use.'

type Annotation = { type?: unknown; url_citation?: { url?: unknown; title?: unknown; content?: unknown } }

export async function llmWebSearch(
  input: { userId: string; query: string; maxResults?: number },
  deps: WebSearchDeps = liveWebSearchDeps,
): Promise<{ answer: string; results: WebSearchResult[] }> {
  const query = input.query.trim()
  if (!query) throw new Error('A web search needs a query.')
  const maxResults = Math.min(Math.max(input.maxResults ?? 5, 1), WEB_SEARCH_MAX_RESULTS)
  const target = await deps.resolveChat(input.userId)
  if (target.pool === 'opper' && target.config.provider === PLATFORM_AI_PROVIDER) {
    const apiKey = deps.linkupKey()
    if (!apiKey) {
      throw new LlmNotConfiguredError(
        `Web search on eigenInference (Opper) runs on the hosting's Linkup key, and this server has none (${PLATFORM_SEARCH_LINKUP_API_KEY_ENV} is not set). Ask the hosting to connect web search, or use the company's own OpenRouter key under Settings → AI.`,
      )
    }
    await deps.capCheck(input.userId)
    return linkupSearch({ userId: input.userId, apiKey, query, maxResults, provider: PLATFORM_AI_ACTIVITY_PROVIDER }, deps.linkup)
  }
  if (target.pool !== 'openrouter') {
    // eigenInference is Opper only (handled above); OpenRouter's web plugin serves only the company's own endpoint.
    throw new LlmNotConfiguredError(
      `Web search on the company's own key runs through OpenRouter's web search, and this company's AI runs on ${target.config.provider}, which offers none. Use the company's own OpenRouter key under Settings → AI.`,
    )
  }
  const response = await deps.complete({
    userId: input.userId,
    messages: [
      { role: 'system', content: SEARCH_INSTRUCTIONS },
      { role: 'user', content: query },
    ],
    temperature: 0,
    maxTokens: 1_500,
    task: 'assistant.web_search',
    plugins: [{ id: 'web', max_results: maxResults }],
  })
  const message = (response as { choices?: Array<{ message?: { content?: unknown; annotations?: unknown } }> })?.choices?.[0]?.message
  if (typeof message?.content !== 'string') throw new Error('gateway response is missing choices[0].message.content (string)')
  const annotations = Array.isArray(message.annotations) ? (message.annotations as Annotation[]) : []
  const seen = new Set<string>()
  const results: WebSearchResult[] = []
  for (const a of annotations) {
    const c = a.type === 'url_citation' ? a.url_citation : undefined
    if (!c || typeof c.url !== 'string' || seen.has(c.url)) continue
    seen.add(c.url)
    results.push({
      url: c.url,
      title: typeof c.title === 'string' ? c.title : '',
      snippet: typeof c.content === 'string' ? c.content : '',
    })
  }
  return { answer: message.content.trim(), results }
}
