import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** POST /api/mail/campaigns/<id>/resume. API keys only. */
export const POST: RequestHandler = (event) => campaignRoute(event, 'resume', false)
