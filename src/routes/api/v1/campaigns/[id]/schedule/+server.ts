import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** Owlery's POST /api/v1/campaigns/<id>/schedule: the same handler as /api/mail/campaigns/<id>/schedule. API keys only. */
export const POST: RequestHandler = (event) => campaignRoute(event, 'schedule', true)
