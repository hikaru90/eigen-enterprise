import type { RequestEvent, RequestHandler } from './$types'
import { bookOut, bookPatchSchema } from '$lib/server/mail/api-v1/books'
import { parseBody, V1Error, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { emailPlatform } from '../../../../../lib/core-modules/email/platform/service'

async function book(id: string) {
  const a = emailPlatform().audience
  if (!(await a.findList(id))) throw new V1Error(404, 'Contact book not found', 'NOT_FOUND')
  return a
}

export const GET: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent) => {
  const a = await book(params.id)
  return v1Json(200, bookOut(await a.getListView(params.id)))
})

/**
 * Owlery's updateContactBook. The confirmation mail: doubleOptInContent (HTML
 * with {{ confirm_url }}) or doubleOptInTemplateId (a saved template, e.g. a
 * builder email); Owlery's old editor JSON is refused — send HTML.
 */
export const PATCH: RequestHandler = v1Route({ manage: true }, async ({ params, request }: RequestEvent, key) => {
  const p = await parseBody(request, bookPatchSchema)
  const a = await book(params.id)
  await a.updateList(params.id, {
    ...(p.name !== undefined ? { name: p.name } : {}),
    ...(p.emoji !== undefined ? { emoji: p.emoji } : {}),
    ...(p.description !== undefined ? { description: p.description } : {}),
    ...(p.properties !== undefined ? { properties: p.properties } : {}),
    ...(p.variables !== undefined ? { fields: p.variables } : {}),
    ...(p.publicSignup !== undefined ? { publicSignup: p.publicSignup } : {}),
    ...(p.doubleOptInEnabled !== undefined ? { doubleOptIn: p.doubleOptInEnabled } : {}),
  })
  if (p.doubleOptInContent !== undefined) {
    if (isJsonDocument(p.doubleOptInContent)) {
      throw new V1Error(400, 'doubleOptInContent is HTML here (with {{ confirm_url }}); for a designed mail pass doubleOptInTemplateId.', 'VALIDATION_ERROR', {
        fields: { doubleOptInContent: 'send HTML' },
      })
    }
    await a.setDoubleOptInHtml(params.id, p.doubleOptInContent, key.userId)
  }
  if (p.doubleOptInFrom !== undefined || p.doubleOptInSubject !== undefined || p.doubleOptInTemplateId !== undefined) {
    const l = await a.getList(params.id)
    await a.setDoubleOptInMail(params.id, {
      from: p.doubleOptInFrom === undefined ? l.doiFrom : p.doubleOptInFrom || null,
      subject: p.doubleOptInSubject === undefined ? l.doiSubject : p.doubleOptInSubject || null,
      templateId: p.doubleOptInTemplateId === undefined ? l.doiTemplateId : p.doubleOptInTemplateId,
    })
  }
  const view = await a.getListView(params.id)
  await v1Audit(key, { tool: 'email.list_update', activity: `Saved the settings of the contact list ${view.name}` })
  return v1Json(200, bookOut(view))
})

export const DELETE: RequestHandler = v1Route({ manage: true }, async ({ params }: RequestEvent, key) => {
  const a = await book(params.id)
  await a.deleteList(params.id)
  await v1Audit(key, { tool: 'email.list_delete', activity: 'Deleted a contact list' })
  return v1Json(200, { ok: true })
})

/** Structure, not meaning: a body that parses as a JSON object is a document, not HTML. */
function isJsonDocument(content: string): boolean {
  try {
    const v: unknown = JSON.parse(content)
    return typeof v === 'object' && v !== null
  } catch {
    return false
  }
}
