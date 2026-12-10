import type { RequestHandler } from './$types'
import { analyticsRoute } from '$lib/server/mail/api-analytics-store'

/** GET /api/mail/analytics/email-time-series — API keys only (Owlery's /api/v1/analytics/email-time-series; docs/agents/send-mail.md). */
export const GET: RequestHandler = (event) => analyticsRoute(event, 'email-time-series')
