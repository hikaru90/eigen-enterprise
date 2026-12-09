import type { RequestHandler } from './$types'
import { error } from '@sveltejs/kit'
import { brandFontCache } from '$lib/server/brand-theme/font-cache'

/**
 * The company's brand font files from the box's own copy (font-cache.ts), so a
 * visitor's browser never contacts Google Fonts. Public like the app icons: the
 * site's typeface is what the company shows the world. A file's name never
 * changes its bytes once downloaded, so it caches for a year.
 */
export const GET: RequestHandler = async ({ params }) => {
  const bytes = await brandFontCache().file(params.slug, params.file)
  if (!bytes) error(404, 'no such font file')
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': 'font/woff2',
      'cache-control': 'public, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    },
  })
}
