import type { RequestEvent, RequestHandler } from './$types'
import { z } from 'zod'
import { domainOut } from '$lib/server/mail/api-v1/books'
import { parseBody, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../../modules/email/platform/service'

const createSchema = z.object({ name: z.string().trim().min(1).max(253), region: z.string().max(40).optional() }).strict()

/** Owlery's /api/v1/domains: the sender domains with their DNS records, and adding one. */
export const GET: RequestHandler = v1Route({ manage: true }, async () => {
  return v1Json(200, { data: (await emailPlatform().listDomains()).map(domainOut) })
})

/**
 * Adds a domain at Amazon SES with its own DKIM key (tool email.domain_add).
 * Domains live in the region of the company's mail account; another region is refused.
 */
export const POST: RequestHandler = v1Route({ manage: true }, async ({ request }: RequestEvent, key) => {
  const p = await parseBody(request, createSchema)
  const platform = emailPlatform()
  if (p.region) {
    const settings = await platform.owlery.settings()
    if (settings && settings.region !== p.region) {
      throw new V1Error(400, `Domains live in the region of the company's mail account (${settings.region}); leave region out.`, 'VALIDATION_ERROR', {
        fields: { region: `must be ${settings.region}` },
      })
    }
  }
  const d = await platform.addDomain(p.name, key.userId)
  await v1Audit(key, { tool: 'email.domain_add', activity: `Added the sender domain ${d.name}` })
  return v1Json(200, domainOut(d))
})
