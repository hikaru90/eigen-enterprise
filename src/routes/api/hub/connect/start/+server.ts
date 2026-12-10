import type { RequestHandler } from './$types'
import { connectHubRoute, liveConnectHubRuntime } from '../../../../../../modules/connect-hub/http'
import { start } from '../../../../../../modules/connect-hub/service'

/** POST /api/hub/connect/start (plan/phase-connect-relay.md §3): signed by the install, no session. 404 while connect-hub is off. */

/** Overridable in tests. */
export const _deps = { runtime: liveConnectHubRuntime }

export const POST: RequestHandler = ({ request, url }) => connectHubRoute(_deps.runtime, request, url, (deps, req) => start(deps, req))
