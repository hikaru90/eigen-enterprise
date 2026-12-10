import type { RequestHandler } from './$types'
import { analyticsRoute } from '$lib/server/mail/api-analytics-store'

/** GET /api/mail/analytics/reputation-metrics — API keys only (Owlery's /api/v1/analytics/reputation-metrics; docs/agents/send-mail.md). */
export const GET: RequestHandler = (event) => analyticsRoute(event, 'reputation-metrics')
