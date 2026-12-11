import type { RequestEvent, RequestHandler } from './$types'
import { UUID, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { fromAllowed } from '$lib/server/api-keys/mail-scopes'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'

/** Cancel a scheduled mail before it goes out (Owlery's cancelEmail; tool email.log_cancel). */
export const POST: RequestHandler = v1Route({ manage: false }, async ({ params }: RequestEvent, key) => {
  const p = emailPlatform()
  const m = UUID.test(params.emailId) ? await p.store.getMessage(params.emailId) : null
  if (!m || !fromAllowed(key.mailDomain ?? null, m.fromAddress)) throw new V1Error(404, 'Email not found', 'NOT_FOUND')
  await p.cancelScheduled(m.id)
  await v1Audit(key, { tool: 'email.log_cancel', activity: `Cancelled a scheduled email to ${m.toAddress}` })
  return v1Json(200, { ok: true })
})
