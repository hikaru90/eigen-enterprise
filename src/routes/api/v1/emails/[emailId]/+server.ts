import type { RequestEvent, RequestHandler } from './$types'
import { z } from 'zod'
import { parseBody, V1Error, v1Audit, v1Json, v1Route, type V1Key } from '$lib/server/mail/api-v1/http'
import { fromAllowed } from '$lib/server/api-keys/mail-scopes'
import { serializeEmail } from '$lib/server/mail/api-v1/emails'
import { emailPlatform } from '../../../../../../modules/email/platform/service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const patchSchema = z.object({ scheduledAt: z.iso.datetime({ offset: true }) }).strict()

async function message(id: string, key: V1Key) {
  const m = UUID.test(id) ? await emailPlatform().store.getMessage(id) : null
  // A key limited to one sender domain does not see mail sent from another.
  if (!m || !fromAllowed(key.mailDomain ?? null, m.fromAddress)) throw new V1Error(404, 'Email not found', 'NOT_FOUND')
  return m
}

/** One mail with its status timeline (Owlery's getEmail). */
export const GET: RequestHandler = v1Route({ manage: false }, async ({ params }: RequestEvent, key) => {
  const m = await message(params.emailId, key)
  return v1Json(200, serializeEmail(m, await emailPlatform().store.events(m.id)))
})

/** Move a scheduled mail to another time (Owlery's updateEmail; tool email.log_reschedule). */
export const PATCH: RequestHandler = v1Route({ manage: false }, async ({ params, request }: RequestEvent, key) => {
  const { scheduledAt } = await parseBody(request, patchSchema)
  const m = await message(params.emailId, key)
  await emailPlatform().rescheduleScheduled(m.id, new Date(scheduledAt))
  await v1Audit(key, { tool: 'email.log_reschedule', activity: `Moved a scheduled email to ${m.toAddress}` })
  return v1Json(200, { ok: true })
})
