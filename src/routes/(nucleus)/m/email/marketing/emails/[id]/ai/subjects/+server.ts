import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { z } from 'zod'
import { m } from '$lib/paraglide/messages.js'
import { errorReport } from '$lib/server/errors/report'
import { OwlAiError } from '../../../../../../../../../lib/core-modules/email/platform/design/ai'
import { liveOwlAi } from '../../../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { readOwlDoc } from '../../../../../../../../../lib/core-modules/email/platform/templates/owl/doc-schema'
import { requireAdmin } from '../../../../../access.server'

/**
 * POST …/emails/<id>/ai/subjects: three subject lines with their preview texts for the email as it is in the editor
 * (saved or not). Nothing is saved; the same as email.template_ai_subjects.
 */
const body = z
  .object({ doc: z.string().min(1), name: z.string().max(200).default(''), subject: z.string().max(998).default(''), description: z.string().max(2000).default('') })
  .strict()

export const POST: RequestHandler = async ({ locals, request }) => {
  const me = await requireAdmin(locals)
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, m.email_ai_need_description())
  const p = parsed.data
  const read = readOwlDoc(p.doc)
  if (!read.ok) error(400, m.email_builder_doc_broken({ reason: read.reason }))
  try {
    return json({ ideas: await liveOwlAi().subjects({ doc: read.doc, templateName: p.name || 'Email', subject: p.subject, description: p.description }, { userId: me.userId, signal: request.signal }) })
  } catch (err) {
    return json(errorReport(err, { attempted: 'Writing subject lines for a marketing email', plain: () => (err instanceof OwlAiError ? err.message : m.email_ai_failed({ status: 502 })) }), { status: 502 })
  }
}
