import { m } from '$lib/paraglide/messages.js'
import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { readOwlDoc } from '../../../../../../../../../lib/core-modules/email/platform/templates/owl/doc-schema'
import { endEditSession } from '../../../../../../../../../lib/core-modules/email/platform/design/ai'
import { liveOwlAi } from '../../../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { aiStreamResponse } from '../../../../../../../../../lib/core-modules/email/platform/design/sse'
import { requireAdmin } from '../../../../../access.server'

/**
 * POST …/emails/<id>/ai/edit — change the email by an instruction (Owlery's owl-pi-edit):
 * a section (sectionId), an element or its section (owlId + scope), or the whole email; streamed.
 * A sessionId continues the conversation (follow-ups). Answers the changed doc for the builder;
 * nothing is saved (email.template_ai_edit saves for the agent and the CLI).
 * DELETE ends a conversation (the panel's Close).
 */
const body = z
  .object({
    doc: z.string().min(1),
    instruction: z.string().trim().min(1).max(4000),
    sectionId: z.string().min(1).max(100).optional(),
    owlId: z.string().min(1).max(100).optional(),
    scope: z.enum(['element', 'section']).optional(),
    sessionId: z.string().min(1).max(100).optional(),
    name: z.string().max(200).default(''),
    subject: z.string().max(998).default(''),
    description: z.string().max(2000).default(''),
  })
  .strict()

export const POST: RequestHandler = async ({ locals, request }) => {
  const me = await requireAdmin(locals)
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, m.email_ai_need_instruction())
  const p = parsed.data
  const read = readOwlDoc(p.doc)
  if (!read.ok) error(400, m.email_builder_doc_broken({ reason: read.reason }))
  return aiStreamResponse(request.signal, async (emit, signal) => {
    const out = await liveOwlAi().edit(
      {
        doc: read.doc,
        instruction: p.instruction,
        templateName: p.name || 'Email',
        subject: p.subject,
        description: p.description,
        ...(p.sectionId ? { sectionId: p.sectionId } : {}),
        ...(p.owlId ? { owlId: p.owlId } : {}),
        ...(p.scope ? { scope: p.scope } : {}),
        ...(p.sessionId ? { sessionId: p.sessionId } : {}),
      },
      { userId: me.userId, signal, emit },
    )
    return { doc: out.doc, sessionId: out.sessionId, part: out.part }
  })
}

export const DELETE: RequestHandler = async ({ locals, request }) => {
  await requireAdmin(locals)
  const parsed = z.object({ sessionId: z.string().min(1).max(100) }).safeParse(await request.json().catch(() => null))
  if (parsed.success) endEditSession(parsed.data.sessionId)
  return new Response(null, { status: 204 })
}
