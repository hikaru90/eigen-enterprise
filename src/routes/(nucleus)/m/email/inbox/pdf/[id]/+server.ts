import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { m } from '$lib/paraglide/messages.js'
import { getLocale } from '$lib/paraglide/runtime'
import { appKernel } from '$lib/server/boot'
import { attachmentHeaders } from '../../../../../../../lib/core-modules/email/inbox/attachments'
import { INBOX_ERROR_STATUS, InboxError } from '../../../../../../../lib/core-modules/email/inbox/errors'
import { isUuid } from '../../../../../../../lib/core-modules/email/inbox/url'
import { requireMember } from '../../../access.server'

/**
 * "Save as PDF" on an open mail (wish cd8d6a31): the thread printed by the registry read
 * `email.thread_export_pdf`, as the signed-in person. GET ?tz=<IANA name>, the reader's time zone.
 * A refusal is a plain sentence the reader shows.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
  const me = await requireMember(locals)
  if (!isUuid(params.id)) return text(404, m.email_inbox_no_such_mail())
  const timeZone = url.searchParams.get('tz')
  const kernel = await appKernel()
  try {
    const out = (await kernel.registry.execute(
      'email.thread_export_pdf',
      { messageId: params.id, language: getLocale(), ...(timeZone ? { timeZone } : {}) },
      { principal: { id: me.userId, kind: 'human', roles: [me.isAdmin ? 'admin' : 'member'] }, requestId: randomUUID() },
    )) as { filename: string; mime: string; dataB64: string }
    const bytes = new Uint8Array(Buffer.from(out.dataB64, 'base64'))
    return new Response(bytes, { headers: attachmentHeaders({ bytes, filename: out.filename, contentType: out.mime, inline: false }) })
  } catch (err) {
    if (err instanceof InboxError) return text(INBOX_ERROR_STATUS[err.code], err.message)
    throw err
  }
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } })
}
