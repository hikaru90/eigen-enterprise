import type { RequestHandler } from './$types'
import { liveHostedAddress } from '$lib/server/domains/live'

/** The Domain act on a hosted box: the free <slug>.eigenenterprise.app for email (domains.use_hosted_address). */
export const POST: RequestHandler = (event) => liveHostedAddress()(event)
