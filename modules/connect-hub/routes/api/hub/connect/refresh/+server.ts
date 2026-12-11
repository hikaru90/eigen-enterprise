import type { RequestHandler } from '../../../../../../../contracts/sdk/official'
import { connectHubRoute, liveConnectHubRuntime } from '../../../../../http'
import { refresh } from '../../../../../service'

/** POST /api/hub/connect/refresh (plan/phase-connect-relay.md §3): signed by the install, no session. 404 while connect-hub is off. */

/** Overridable in tests. */
export const _deps = { runtime: liveConnectHubRuntime }

export const POST: RequestHandler = ({ request, url }) => connectHubRoute(_deps.runtime, request, url, (deps, req) => refresh(deps, req))
