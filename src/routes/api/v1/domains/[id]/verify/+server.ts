import type { RequestEvent, RequestHandler } from './$types'
import { domainOut } from '$lib/server/mail/api-v1/books'
import { V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { domainAllowed } from '$lib/server/api-keys/mail-scopes'
import { emailPlatform } from '../../../../../../../modules/email/platform/service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Ask Amazon again whether the DNS records are in place (Owlery's refreshDomainVerification; tool email.domain_recheck). */
export const POST: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => {
  const p = emailPlatform()
  const found = UUID.test(params.id) ? await p.getDomain(params.id) : null
  if (!found || !domainAllowed(key.mailDomain ?? null, found.name)) throw new V1Error(404, 'Domain not found', 'NOT_FOUND')
  const d = await p.recheckDomain(found.id)
  await v1Audit(key, { tool: 'email.domain_recheck', activity: `Re-checked the sender domain ${d.name}` })
  return v1Json(200, domainOut(d))
})
