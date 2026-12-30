import { m } from '$lib/paraglide/messages.js'
import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { builderLibrary, composeLibrary, liveOwlAi } from '../../../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { aiStreamResponse } from '../../../../../../../../../lib/core-modules/email/platform/design/sse'
import { requireAdmin } from '../../../../../access.server'

/**
 * POST …/emails/<id>/ai/compose — build a whole email from a description (Owlery's
 * owl-ai-compose), streamed: the decision model picks the sections, the AI writes their copy.
 * Answers the new doc (with subject and preheader) for the builder to show; nothing is saved
 * until the person saves (email.template_ai_compose saves it for the agent and the CLI).
 */
const body = z.object({ name: z.string().max(200).default(''), subject: z.string().max(998).default(''), description: z.string().trim().min(1).max(4000), pictures: z.array(z.string().min(1).max(300)).max(20).optional() }).strict()

export const POST: RequestHandler = async ({ locals, request }) => {
  const me = await requireAdmin(locals)
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, m.email_ai_need_description())
  const p = parsed.data
  return aiStreamResponse(request.signal, async (emit, signal) => {
    const lib = await builderLibrary()
    const out = await liveOwlAi().compose(
      { description: p.description, templateName: p.name || 'Email', subject: p.subject, shell: lib.shell, library: composeLibrary(lib), ...(p.pictures ? { pictures: p.pictures } : {}) },
      { userId: me.userId, signal, emit },
    )
    return { doc: { ...out.doc, preheader: out.preheader ?? out.doc.preheader ?? '' }, subject: out.subject ?? null, ignored: out.ignored }
  })
}
