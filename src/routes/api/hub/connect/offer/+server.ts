import type { RequestHandler } from './$types'
import { connectHubRoute, liveConnectHubRuntime } from '../../../../../../modules/connect-hub/http'
import { offer } from '../../../../../../modules/connect-hub/service'

/** GET /api/hub/connect/offer (plan/phase-connect-relay.md §3): what the relay signs in for now. Signed by the install. 404 while connect-hub is off. */

/** Overridable in tests. */
export const _deps = { runtime: liveConnectHubRuntime }

export const GET: RequestHandler = ({ request, url }) => connectHubRoute(_deps.runtime, request, url, (deps, req) => offer(deps, req))
