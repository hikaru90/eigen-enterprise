import type { RequestHandler } from '$lib/module-kit/types'
import { guideRoute, parseJsonBody } from '../../handler'

/** POST { step, locale }: suggestions from what the company wrote. */
export const POST: RequestHandler = async ({ locals, request }) => guideRoute('brand.guide_suggest', await parseJsonBody(request), locals.user)
