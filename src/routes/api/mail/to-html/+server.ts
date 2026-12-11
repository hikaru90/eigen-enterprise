import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { emailPlatform } from '../../../../lib/core-modules/email/platform/service'
import { TemplateError, TemplateRenderError } from '../../../../lib/core-modules/email/platform/templates/service'

/**
 * POST /api/mail/to-html — render email content to mail HTML (Owlery's /api/to-html): an API key
 * (Authorization: Bearer) or a signed-in member. Body: { format: owl | mjml | html, body, subject?,
 * variables?, allowMissing? } — an owl body is a builder doc as JSON. Answers { subject, html,
 * text, missing, problems, issues? }; asset links absolute. Nothing is saved or sent (the same as
 * the read tool email.template_render).
 */
const body = z
  .object({
    format: z.enum(['owl', 'mjml', 'html']),
    body: z.string().min(1).max(2_000_000),
    subject: z.string().max(998).optional(),
    variables: z.record(z.string().max(100), z.string().max(10_000)).default({}),
    allowMissing: z.boolean().default(false),
  })
  .strict()

export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 })
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return json({ error: 'invalid_request', fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'body', i.message])) }, { status: 400 })
  }
  const p = parsed.data
  try {
    return json(await emailPlatform().templates.renderDraft({ format: p.format, body: p.body, ...(p.subject !== undefined ? { subject: p.subject } : {}), variables: p.variables, allowMissing: p.allowMissing }))
  } catch (err) {
    if (err instanceof TemplateRenderError) return json({ error: 'render_failed', message: err.message, missing: err.missing, problems: err.problems }, { status: 422 })
    if (err instanceof TemplateError) return json({ error: 'invalid_template', message: err.message }, { status: 422 })
    throw err
  }
}
