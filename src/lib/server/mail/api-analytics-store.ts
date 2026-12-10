import { json, type RequestEvent } from '@sveltejs/kit'
import { mailAnalytics } from '../../../../modules/email/platform/analytics/service'
import { mailKeyScopes } from '$lib/server/api-keys/mail-scopes'
import { handleAnalytics, type MailAnalyticsApiDeps } from './api-analytics'

export function mailAnalyticsDeps(): MailAnalyticsApiDeps {
  return { scopes: mailKeyScopes, analytics: mailAnalytics }
}

/**
 * One SvelteKit handler for /api/mail/analytics/* and Owlery's /api/v1/analytics/* — API keys only
 * (docs/agents/send-mail.md). Query: days (7 | 30 | 90), kind (all | transactional | marketing), sender,
 * domain. A session cookie never sets locals.apiKeyAuth, so cookie callers get 401.
 */
export async function analyticsRoute(event: RequestEvent, which: 'email-time-series' | 'reputation-metrics'): Promise<Response> {
  const apiKey = event.locals.apiKeyAuth ?? null
  if (!apiKey || !event.locals.user) return json({ error: 'unauthorized' }, { status: 401 })
  const res = await handleAnalytics(mailAnalyticsDeps(), { apiKey, which, params: event.url.searchParams })
  return json(res.body, { status: res.status })
}
