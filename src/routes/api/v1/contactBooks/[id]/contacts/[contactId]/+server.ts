import type { RequestEvent, RequestHandler } from './$types'
import { contactInputSchema, contactPatchSchema, contactV1, propertiesIn } from '$lib/server/mail/api-v1/books'
import { parseBody, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../../../../lib/core-modules/email/platform/service'

/** The contact of this book, or a 404 (the book first, as Owlery). */
async function contact(listId: string, contactId: string) {
  const a = emailPlatform().audience
  if (!(await a.findList(listId))) throw new V1Error(404, 'Contact book not found', 'NOT_FOUND')
  const c = await a.getContact(contactId)
  if (!c || c.listId !== listId) throw new V1Error(404, 'Contact not found', 'NOT_FOUND')
  return { a, c }
}

export const GET: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent) => {
  const { c } = await contact(params.id, params.contactId)
  return v1Json(200, contactV1(c))
})

/** Owlery's updateContactInContactBook: subscribed true re-subscribes, false unsubscribes. */
export const PATCH: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const p = await parseBody(request, contactPatchSchema)
  const { a, c } = await contact(params.id, params.contactId)
  const updated = await a.updateContact(c.id, {
    ...(p.email !== undefined ? { email: p.email } : {}),
    ...(p.firstName !== undefined ? { firstName: p.firstName } : {}),
    ...(p.lastName !== undefined ? { lastName: p.lastName } : {}),
    ...(p.properties ? { properties: propertiesIn(p.properties)! } : {}),
    ...(p.subscribed !== undefined ? { subscribed: p.subscribed } : {}),
  })
  await v1Audit(key, { tool: 'email.contact_update', activity: `Changed ${updated.email} on a contact list` })
  return v1Json(200, contactV1(updated))
})

/** Owlery's PUT: upsert by the body's address (as POST …/contacts). */
export const PUT: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const p = await parseBody(request, contactInputSchema)
  const a = emailPlatform().audience
  if (!(await a.findList(params.id))) throw new V1Error(404, 'Contact book not found', 'NOT_FOUND')
  const out = await a.addContact(params.id, {
    email: p.email,
    firstName: p.firstName ?? null,
    lastName: p.lastName ?? null,
    ...(p.properties ? { properties: propertiesIn(p.properties)! } : {}),
    ...(p.subscribed !== undefined ? { subscribed: p.subscribed } : {}),
    ...(p.emailConfirmed !== undefined ? { emailConfirmed: p.emailConfirmed } : {}),
  })
  await v1Audit(key, { tool: 'email.contact_add', activity: `Added ${out.contact.email} to a contact list` })
  return v1Json(200, { contactId: out.contact.id, status: out.contact.status, created: out.created })
})

export const DELETE: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => {
  const { a, c } = await contact(params.id, params.contactId)
  await a.removeContact(c.id)
  await v1Audit(key, { tool: 'email.contact_remove', activity: 'Removed a person from a contact list' })
  return v1Json(200, { ok: true })
})
