import { m } from '$lib/paraglide/messages.js'
import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { fetchPublicUrl } from '$lib/server/web/fetch-page'
import { liveOwlAiDeps } from '../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { inferDesignFromSite } from '../../../../../../../lib/core-modules/email/platform/design/infer'
import { mailDesign } from '../../../../../../../lib/core-modules/email/platform/design/live'
import { aiStreamResponse } from '../../../../../../../lib/core-modules/email/platform/design/sse'
import { requireAdmin } from '../../../access.server'

/**
 * POST …/design/infer — propose email design values from a website (Owlery's design-system
 * infer), streamed: what the CSS uses, each value the decision model picks, the notes as the AI
 * writes them. Saves the proposal only (email.design_infer); the admin accepts on the page.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  const me = await requireAdmin(locals)
  const parsed = z.object({ url: z.string().trim().min(3).max(2000) }).strict().safeParse(await request.json().catch(() => null))
  if (!parsed.success) error(400, m.email_design_give_address())
  return aiStreamResponse(request.signal, async (emit, signal) => {
    const proposal = await inferDesignFromSite(
      parsed.data.url,
      { userId: me.userId, signal, emit },
      { fetchUrl: (url, maxBytes) => fetchPublicUrl(url, { maxBytes }), ai: liveOwlAiDeps, design: mailDesign() },
    )
    return { proposal }
  })
}
