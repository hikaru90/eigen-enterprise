import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { handleAnalytics } from '$lib/server/mail/api-analytics'
import { mailAnalyticsDeps } from '$lib/server/mail/api-analytics-store'

/**
 * GET /api/mail/analytics/reputation-metrics — API keys only (Owlery's /api/v1/analytics/reputation-metrics; docs/agents/send-mail.md).
 * Query: days (7 | 30 | 90), kind (all | transactional | marketing), sender, domain. A session cookie gets 401.
 */
export const GET: RequestHandler = async (event) => {
  const apiKey = event.locals.apiKeyAuth ?? null
  if (!apiKey || !event.locals.user) return json({ error: 'unauthorized' }, { status: 401 })
  const res = await handleAnalytics(mailAnalyticsDeps(), { apiKey, which: 'reputation-metrics', params: event.url.searchParams })
  return json(res.body, { status: res.status })
}
