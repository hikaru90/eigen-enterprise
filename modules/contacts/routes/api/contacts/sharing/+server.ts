import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { contactsSharingResponse } from '../../../../http'

/**
 * The contacts list's "Share with…" and "Make private" for every selected
 * contact at once (Contribute 9d28020a): one call, `{ changed, skipped }`.
 */
export const POST: RequestHandler = ({ locals, request }) =>
  contactsSharingResponse(locals.user, request)
