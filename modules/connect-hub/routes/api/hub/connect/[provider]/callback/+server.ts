import type { RequestHandler } from '../../../../../../../../contracts/sdk/official'
import { connectHubCallbackRoute, liveConnectHubRuntime } from '../../../../../../http'

/**
 * GET /api/hub/connect/<provider>/callback?code&state (plan/phase-connect-relay.md §3): the person's
 * browser, back from Google / Microsoft. Exchanges the code, seals a handoff and sends the browser
 * to the install's relay route with `handoff=<id>`; otherwise a plain error page. 404 while connect-hub is off.
 */

/** Overridable in tests. */
export const _deps = { runtime: liveConnectHubRuntime }

export const GET: RequestHandler<{ provider: string }> = ({ params, url }) => connectHubCallbackRoute(_deps.runtime, params.provider, url)
