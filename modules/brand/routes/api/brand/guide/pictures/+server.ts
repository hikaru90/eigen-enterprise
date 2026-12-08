import type { RequestHandler } from '$lib/module-kit/types'
import { guideRoute, parseJsonBody } from '../../handler'

/** POST { mime, dataB64 }: store a picture, answers its id. */
export const POST: RequestHandler = async ({ locals, request }) => guideRoute('brand.guide_picture_add', await parseJsonBody(request), locals.user)
