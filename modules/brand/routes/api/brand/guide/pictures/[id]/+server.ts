import { error } from '@sveltejs/kit'
import { z } from 'zod'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { liveGuideStore } from '../../../../../../guide/tools'

/** GET: a picture of the brand guideline (any signed-in member; its content never changes under its id). */
export const GET: RequestHandler = async ({ locals, params }) => {
  if (!locals.user) error(401, 'Sign in first.')
  const id = z.string().uuid().safeParse(params.id)
  const picture = id.success ? await (await liveGuideStore()).picture(id.data) : null
  if (!picture) error(404, 'This picture does not exist.')
  return new Response(picture.bytes as unknown as BodyInit, {
    headers: { 'content-type': picture.mime, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  })
}
