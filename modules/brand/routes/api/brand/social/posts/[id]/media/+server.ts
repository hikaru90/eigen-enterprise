import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { liveSocial, socialJson } from '../../../../../../../server/social'
import { parseMediaForm, personActor, readJson } from '../../../../../../../social/http'

/**
 * An uploaded post's files, edited afterwards (owner wish 61a2ab4a).
 * POST multipart: add files (`files`, optional `at` position) — brand.social_media_add.
 * PUT JSON { mediaIds }: the new order — brand.social_media_reorder.
 */
export const POST: RequestHandler = ({ locals, params, request }) =>
  socialJson(`Adding files to the social post ${params.id} (Brand › Social)`, async () => {
    personActor(locals.user)
    const { files, at } = await parseMediaForm(await request.formData())
    return (await liveSocial().media()).addMedia(params.id, files, at)
  })

const reorderBody = z.object({ mediaIds: z.array(z.string().uuid()).min(1) }).strict()

export const PUT: RequestHandler = ({ locals, params, request }) =>
  socialJson(`Reordering the files of the social post ${params.id} (Brand › Social)`, async () => {
    personActor(locals.user)
    const { mediaIds } = reorderBody.parse(await readJson(request))
    return (await liveSocial().media()).reorderMedia(params.id, mediaIds)
  })
