import type { RequestHandler } from './$types'
import { connectHubRoute, liveConnectHubRuntime } from '../../../../../../modules/connect-hub/http'
import { redeem } from '../../../../../../modules/connect-hub/service'

/** POST /api/hub/connect/redeem (plan/phase-connect-relay.md §3): signed by the install, no session. 404 while connect-hub is off. */

/** Overridable in tests. */
export const _deps = { runtime: liveConnectHubRuntime }

export const POST: RequestHandler = ({ request, url }) => connectHubRoute(_deps.runtime, request, url, (deps, req) => redeem(deps, req))
