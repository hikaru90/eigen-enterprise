import type { RequestEvent, RequestHandler } from './$types'
import { bookCreateSchema, bookOut } from '$lib/server/mail/api-v1/books'
import { parseBody, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../lib/core-modules/email/platform/service'

/** Owlery's /api/v1/contactBooks: the contact lists (?search by name) and creating one. */
export const GET: RequestHandler = v1Route({ manage: true }, async ({ url }: RequestEvent) => {
  const lists = await emailPlatform().audience.listLists(url.searchParams.get('search') ?? undefined)
  return v1Json(200, { data: lists.map(bookOut) })
})

/** Like Owlery, a new book has double opt-in on unless doubleOptInEnabled is false. */
export const POST: RequestHandler = v1Route({ manage: true }, async ({ request }: RequestEvent, key) => {
  const p = await parseBody(request, bookCreateSchema)
  const a = emailPlatform().audience
  const l = await a.createList(
    { name: p.name, doubleOptIn: p.doubleOptInEnabled ?? true, emoji: p.emoji ?? null, fields: p.variables ?? [], description: p.description ?? null },
    key.userId,
  )
  await v1Audit(key, { tool: 'email.list_create', activity: `Created the contact list ${l.name}` })
  return v1Json(200, bookOut(await a.getListView(l.id)))
})
