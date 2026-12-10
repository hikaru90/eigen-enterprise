import type { RequestEvent, RequestHandler } from './$types'
import { domainOut } from '$lib/server/mail/api-v1/books'
import { V1Error, v1Audit, v1Json, v1Route, type V1Key } from '$lib/server/mail/api-v1/http'
import { domainAllowed } from '$lib/server/api-keys/mail-scopes'
import { emailPlatform } from '../../../../../../modules/email/platform/service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function domain(id: string, key: V1Key) {
  const d = UUID.test(id) ? await emailPlatform().getDomain(id) : null
  // A key limited to one sender domain sees and changes only that one.
  if (!d || !domainAllowed(key.mailDomain ?? null, d.name)) throw new V1Error(404, 'Domain not found', 'NOT_FOUND')
  return d
}

export const GET: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => v1Json(200, domainOut(await domain(params.id, key))))

/** Removes the domain (tool email.domain_delete); an adopted one stays at Amazon. */
export const DELETE: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => {
  const d = await domain(params.id, key)
  await emailPlatform().deleteDomain(d.id)
  await v1Audit(key, { tool: 'email.domain_delete', activity: `Removed the sender domain ${d.name}` })
  return v1Json(200, { ok: true })
})
