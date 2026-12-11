import type { RequestEvent, RequestHandler } from './$types'
import { bulkAddSchema, bulkDeleteSchema, propertiesIn } from '$lib/server/mail/api-v1/books'
import { parseBody, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../../../../lib/core-modules/email/platform/service'

async function book(id: string) {
  const a = emailPlatform().audience
  if (!(await a.findList(id))) throw new V1Error(404, 'Contact book not found', 'NOT_FOUND')
  return a
}

/** Owlery's bulkAddContacts: up to 1000, added in the background (each like POST …/contacts). */
export const POST: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const { contacts } = await parseBody(request, bulkAddSchema)
  const a = await book(params.id)
  const { queued } = await a.bulkAddContacts(
    params.id,
    contacts.map((c) => ({
      email: c.email,
      firstName: c.firstName ?? null,
      lastName: c.lastName ?? null,
      ...(c.properties ? { properties: propertiesIn(c.properties)! } : {}),
      ...(c.subscribed !== undefined ? { subscribed: c.subscribed } : {}),
      ...(c.emailConfirmed !== undefined ? { emailConfirmed: c.emailConfirmed } : {}),
    })),
  )
  await v1Audit(key, { tool: 'email.contacts_bulk_add', activity: `Queued ${queued} people for a contact list` })
  return v1Json(200, { message: `Queued ${queued} contacts for processing`, count: queued })
})

/** Owlery's bulk delete: { contactIds } or { emails }. */
export const DELETE: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const body = await parseBody(request, bulkDeleteSchema)
  const a = await book(params.id)
  const count = await a.bulkRemoveContacts(params.id, 'contactIds' in body ? { ids: body.contactIds } : { emails: body.emails })
  await v1Audit(key, { tool: 'email.contacts_bulk_remove', activity: `Removed ${count} people from a contact list` })
  return v1Json(200, { success: true, count })
})
