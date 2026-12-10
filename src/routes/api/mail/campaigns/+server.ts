import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** GET /api/mail/campaigns (list) and POST /api/mail/campaigns (create; sendNow / scheduledAt start it). API keys only. */
export const GET: RequestHandler = (event) => campaignRoute(event, 'list', false)
export const POST: RequestHandler = (event) => campaignRoute(event, 'create', true)
