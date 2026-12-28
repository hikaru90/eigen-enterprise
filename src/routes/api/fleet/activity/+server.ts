import type { RequestHandler } from './$types'
import { env } from '$env/dynamic/private'
import { activityHandler } from '$lib/server/fleet/activity'
import { liveActivity } from '$lib/server/fleet/activity-live'

/** Loopback only in practice: ee calls it on OS_INTERNAL_PORT with the per-box token (managed mode, feature `activity`). */
export const GET: RequestHandler = ({ request }) => activityHandler({ token: env.EE_FLEET_LOCAL_TOKEN, read: liveActivity })(request)
