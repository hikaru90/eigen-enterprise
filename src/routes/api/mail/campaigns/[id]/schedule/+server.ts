import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** POST /api/mail/campaigns/<id>/schedule — send now, or at scheduledAt. API keys only. */
export const POST: RequestHandler = (event) => campaignRoute(event, 'schedule', true)
