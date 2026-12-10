import type { RequestHandler } from './$types'
import { campaignRoute } from '$lib/server/mail/api-campaigns-route'

/** One campaign: GET (with its stats), PATCH (change it), DELETE. API keys only. */
export const GET: RequestHandler = (event) => campaignRoute(event, 'get', false)
export const PATCH: RequestHandler = (event) => campaignRoute(event, 'update', true)
export const DELETE: RequestHandler = (event) => campaignRoute(event, 'delete', false)
