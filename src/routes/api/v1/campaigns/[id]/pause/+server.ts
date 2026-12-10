import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** Owlery's POST /api/v1/campaigns/<id>/pause: the same handler as /api/mail/campaigns/<id>/pause. API keys only. */
export const POST: RequestHandler = (event) => campaignRoute(event, 'pause', false)
