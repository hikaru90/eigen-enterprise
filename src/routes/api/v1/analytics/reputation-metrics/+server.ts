import type { RequestHandler } from './$types'
import { analyticsRoute } from '$lib/server/mail/api-analytics-store'

/** Owlery's GET /api/v1/analytics/reputation-metrics: the same handler as /api/mail/analytics/reputation-metrics. API keys only. */
export const GET: RequestHandler = (event) => analyticsRoute(event, 'reputation-metrics')
