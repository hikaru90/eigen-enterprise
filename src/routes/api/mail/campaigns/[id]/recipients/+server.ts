import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** GET /api/mail/campaigns/<id>/recipients — per-recipient delivery records (status, limit, before). API keys only. */
export const GET: RequestHandler = (event) => campaignRoute(event, 'recipients', false)
