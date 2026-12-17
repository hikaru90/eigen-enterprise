import { m } from '$lib/paraglide/messages.js'
import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { liveOwlAi } from '../../../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { mailDesign } from '../../../../../../../../../lib/core-modules/email/platform/design/live'
import { MailDesignError } from '../../../../../../../../../lib/core-modules/email/platform/design/service'
import { aiStreamResponse } from '../../../../../../../../../lib/core-modules/email/platform/design/sse'
import { requireAdmin } from '../../../../../access.server'

/**
 * POST …/design/sections/<id>/ai — change a saved section by an instruction (Owlery's
 * design-system Pi edit and its "reapply the design"), streamed. Answers the new HTML for the
 * page to show and save (Save is email.section_save; email.section_ai_edit does both for the
 * agent and the CLI).
 */
export const POST: RequestHandler = async ({ locals, params, request }) => {
  const me = await requireAdmin(locals)
  const parsed = z.object({ instruction: z.string().trim().min(1).max(4000) }).strict().safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, m.email_ai_need_instruction())
  const section = await mailDesign()
    .getSection(params.id)
    .catch((err: unknown) => {
      if (err instanceof MailDesignError) error(404, err.message)
      throw err
    })
  return aiStreamResponse(request.signal, async (emit, signal) => {
    const html = await liveOwlAi().editSection(
      { html: section.html, name: section.name, description: section.description, instruction: parsed.data.instruction },
      { userId: me.userId, signal, emit },
    )
    return { html }
  })
}
