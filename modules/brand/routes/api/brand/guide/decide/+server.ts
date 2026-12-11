import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { guideRoute, parseJsonBody } from '../../handler'

/** POST { step }: the decider decides a step as it is saved. */
export const POST: RequestHandler = async ({ locals, request }) => guideRoute('brand.guide_decide', await parseJsonBody(request), locals.user)
