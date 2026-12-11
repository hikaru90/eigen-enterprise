import type { RequestHandler } from '../../../../../../../contracts/sdk/official'
import { liveTraceHubRuntime, traceHubRoute } from '../../../../../http'
import { withdrawBatch } from '../../../../../service'

/** DELETE /api/hub/traces/:batchId — a box withdraws one batch it sent. Signed; 404 while trace-hub is off. */

/** Overridable in tests. */
export const _deps = { runtime: liveTraceHubRuntime }

export const DELETE: RequestHandler<{ batchId: string }> = ({ request, url, params }) =>
  traceHubRoute(_deps.runtime, request, url, (deps, req) => withdrawBatch(deps, req, params.batchId))
