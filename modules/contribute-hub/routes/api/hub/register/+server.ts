import type { RequestHandler } from '../../../../../../contracts/sdk/official'
import { hubRoute, liveRegisterRuntime } from '../../../../http'
import { register } from '../../../../service'

/**
 * POST /api/hub/register — an install registers its Ed25519 public key with
 * the hub or sign-in relay (plan/contribute-phone-home.md §3, plan/phase-connect-relay.md).
 * No session: any install may register (owner, Q2), rate-limited per install id.
 * 404 while neither contribute-hub nor connect-hub is active.
 */

/** Overridable in tests. */
export const _deps = { runtime: liveRegisterRuntime }

export const POST: RequestHandler = ({ request, url }) => hubRoute(_deps.runtime, request, url, (deps, req) => register(deps, req.body))
