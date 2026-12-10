import type { RequestHandler } from './$types'
import { analyticsRoute } from '$lib/server/mail/api-analytics-store'

/** Owlery's GET /api/v1/analytics/email-time-series: the same handler as /api/mail/analytics/email-time-series. API keys only. */
export const GET: RequestHandler = (event) => analyticsRoute(event, 'email-time-series')
