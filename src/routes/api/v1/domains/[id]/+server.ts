import type { RequestEvent, RequestHandler } from './$types'
import { domainOut } from '$lib/server/mail/api-v1/books'
import { V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../../../modules/email/platform/service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function domain(id: string) {
  const d = UUID.test(id) ? await emailPlatform().getDomain(id) : null
  if (!d) throw new V1Error(404, 'Domain not found', 'NOT_FOUND')
  return d
}

export const GET: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent) => v1Json(200, domainOut(await domain(params.id))))

/** Removes the domain (tool email.domain_delete); an adopted one stays at Amazon. */
export const DELETE: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => {
  const d = await domain(params.id)
  await emailPlatform().deleteDomain(d.id)
  await v1Audit(key, { tool: 'email.domain_delete', activity: `Removed the sender domain ${d.name}` })
  return v1Json(200, { ok: true })
})
