import { m } from '$lib/paraglide/messages.js'
import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { readOwlDoc } from '../../../../../../../../../lib/core-modules/email/platform/templates/owl/doc-schema'
import { liveOwlAi } from '../../../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { aiStreamResponse } from '../../../../../../../../../lib/core-modules/email/platform/design/sse'
import { requireAdmin } from '../../../../../access.server'

/**
 * POST …/emails/<id>/ai/copy — write the copy of the email's (or one section's) slots (Owlery's
 * owl-ai), streamed. Answers the doc with the copy applied for the builder; nothing is saved
 * (email.template_ai_copy saves for the agent and the CLI).
 */
const body = z
  .object({
    doc: z.string().min(1),
    prompt: z.string().max(4000).default(''),
    sectionId: z.string().min(1).max(100).optional(),
    name: z.string().max(200).default(''),
    subject: z.string().max(998).default(''),
    description: z.string().max(2000).default(''),
  })
  .strict()

export const POST: RequestHandler = async ({ locals, request }) => {
  const me = await requireAdmin(locals)
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, 'Send { doc, prompt, sectionId? }.')
  const p = parsed.data
  const read = readOwlDoc(p.doc)
  if (!read.ok) error(400, m.email_builder_doc_broken({ reason: read.reason }))
  return aiStreamResponse(request.signal, async (emit, signal) => {
    const out = await liveOwlAi().writeCopy(
      { doc: read.doc, templateName: p.name || 'Email', subject: p.subject, description: p.description, prompt: p.prompt, ...(p.sectionId ? { sectionId: p.sectionId } : {}) },
      { userId: me.userId, signal, emit },
    )
    return { doc: out.doc, subject: out.copy.subject ?? null, ignored: out.copy.ignored }
  })
}
