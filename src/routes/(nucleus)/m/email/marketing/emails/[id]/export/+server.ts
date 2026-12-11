import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { emailPlatform } from '../../../../../../../../lib/core-modules/email/platform/service'
import { TemplateError, TemplateRenderError } from '../../../../../../../../lib/core-modules/email/platform/templates/service'
import { requireMember } from '../../../../access.server'

/**
 * GET …/emails/<id>/export — the saved email as one standalone HTML file (Owlery's template
 * export): its test values, asset links absolute. ?download=1 downloads it; otherwise it opens in
 * the browser. The same as the read tool email.template_export.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
  await requireMember(locals)
  try {
    const out = await emailPlatform().templates.exportHtml(params.id)
    const download = url.searchParams.get('download') === '1'
    return new Response(out.html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        // The page is the mail itself: no script runs in it.
        'content-security-policy': "script-src 'none'; object-src 'none'; base-uri 'none'",
        ...(download ? { 'content-disposition': `attachment; filename="${out.filename}"` } : {}),
      },
    })
  } catch (err) {
    if (err instanceof TemplateError || err instanceof TemplateRenderError) error(422, err.message)
    throw err
  }
}
