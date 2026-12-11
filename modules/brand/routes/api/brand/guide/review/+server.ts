import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { guideRoute, parseJsonBody } from '../../handler'

/** POST { step }: the decision model checks a step as it is saved. */
export const POST: RequestHandler = async ({ locals, request }) => guideRoute('brand.guide_review', await parseJsonBody(request), locals.user)
