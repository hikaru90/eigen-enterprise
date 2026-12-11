import type { RequestHandler } from '../../../../../../../contracts/sdk/official'
import { hubRoute, liveHubRuntime } from '../../../../../http'
import { deleteContribution, upsertContribution } from '../../../../../service'

/**
 * PUT /api/hub/contributions/:remoteId — an install shares (or updates) one
 * proposal; idempotent. DELETE withdraws it. No session: signed by the
 * install (contracts/sdk/official/contribute-wire.ts). 404 while the
 * contribute-hub module is off.
 */

/** Overridable in tests. */
export const _deps = { runtime: liveHubRuntime }

export const PUT: RequestHandler<{ remoteId: string }> = ({ request, url, params }) =>
  hubRoute(_deps.runtime, request, url, (deps, req) => upsertContribution(deps, req, params.remoteId))

export const DELETE: RequestHandler<{ remoteId: string }> = ({ request, url, params }) =>
  hubRoute(_deps.runtime, request, url, (deps, req) => deleteContribution(deps, req, params.remoteId))
