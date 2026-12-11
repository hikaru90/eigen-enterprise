import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { MAIL_ASSET_ID } from '../../../../../lib/core-modules/email/platform/design/asset-urls'
import { mailDesign } from '../../../../../lib/core-modules/email/platform/design/live'

/**
 * GET /api/mail/assets/<id> — a file of the email asset library (Owlery's /api/design-asset),
 * public: mail clients fetch images without a session. The id is 32 random bytes (the URL's only
 * secret; nothing lists them). Cached for a week and revalidated by the bytes' hash (a replaced
 * file keeps its address). Served so it can never run as a page: nosniff, a sandboxing CSP, and
 * only image and font types are ever stored (the upload sniffs the bytes; SVG is refused).
 * Email's plugin gate keeps it open when Email is switched off (src/lib/plugins/routes.ts): mail
 * already sent keeps its images.
 */
export const GET: RequestHandler = async ({ params, request }) => {
  if (!MAIL_ASSET_ID.test(params.id)) error(404, 'No such file')
  const found = await mailDesign().readAsset(params.id)
  if (!found) error(404, 'No such file')
  const etag = `"${found.row.sha256}"`
  const headers: Record<string, string> = {
    'content-type': found.row.mime,
    'cache-control': 'public, max-age=604800',
    etag,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'cross-origin',
    // Webmail loads fonts from other origins.
    'access-control-allow-origin': '*',
    'content-disposition': `inline; filename="${found.row.filename.replace(/"/g, '')}"`,
  }
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(Buffer.from(found.bytes), { headers: { ...headers, 'content-length': String(found.bytes.byteLength) } })
}
