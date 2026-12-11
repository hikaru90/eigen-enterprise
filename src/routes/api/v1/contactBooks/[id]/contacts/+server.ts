import type { RequestEvent, RequestHandler } from './$types'
import { contactInputSchema, contactV1, propertiesIn } from '$lib/server/mail/api-v1/books'
import { parseBody, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { CONTACT_STATUSES, type ContactStatus } from '$lib/server/db/email-contacts.schema'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'

async function book(id: string) {
  const a = emailPlatform().audience
  if (!(await a.findList(id))) throw new V1Error(404, 'Contact book not found', 'NOT_FOUND')
  return a
}

/** Owlery's listContacts: ?search (address), ?subscribed=true|false or ?status, ?limit, ?cursor. */
export const GET: RequestHandler = v1Route({ manage: true }, async ({ params, url }: RequestEvent) => {
  const a = await book(params.id)
  const sp = url.searchParams
  const statusParam = sp.get('status')
  const subscribed = sp.get('subscribed')
  let status: ContactStatus | undefined
  if (statusParam !== null) {
    if (!(CONTACT_STATUSES as readonly string[]).includes(statusParam)) {
      throw new V1Error(400, 'Validation failed', 'VALIDATION_ERROR', { fields: { status: `one of ${CONTACT_STATUSES.join(', ')}` } })
    }
    status = statusParam as ContactStatus
  } else if (subscribed === 'true') status = 'subscribed'
  const limit = sp.get('limit')
  const page = await a.searchContacts({
    listId: params.id,
    ...(sp.get('search') ? { search: sp.get('search')! } : {}),
    ...(status ? { status } : {}),
    ...(limit ? { limit: Number(limit) || 30 } : { limit: 30 }),
    ...(sp.get('cursor') ? { cursor: sp.get('cursor')! } : {}),
  })
  // Owlery's subscribed=false: everyone not subscribed (pending and unsubscribed).
  const items = subscribed === 'false' && !status ? page.items.filter((c) => c.status !== 'subscribed') : page.items
  return v1Json(200, { data: items.map(contactV1), nextCursor: page.nextCursor })
})

/** Owlery's addOrUpdateContact (emailConfirmed: pre-verified, no confirmation mail). */
export const POST: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const p = await parseBody(request, contactInputSchema)
  const a = await book(params.id)
  const out = await a.addContact(params.id, {
    email: p.email,
    firstName: p.firstName ?? null,
    lastName: p.lastName ?? null,
    ...(p.properties ? { properties: propertiesIn(p.properties)! } : {}),
    ...(p.subscribed !== undefined ? { subscribed: p.subscribed } : {}),
    ...(p.emailConfirmed !== undefined ? { emailConfirmed: p.emailConfirmed } : {}),
  })
  await v1Audit(key, { tool: 'email.contact_add', activity: `Added ${out.contact.email} to a contact list` })
  return v1Json(200, {
    contactId: out.contact.id,
    status: out.contact.status,
    created: out.created,
    doiSent: out.doiSent,
    doiError: out.doiError,
  })
})
