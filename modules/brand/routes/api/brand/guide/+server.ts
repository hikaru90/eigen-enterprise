import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { guideRoute, parseJsonBody } from '../handler'

/** PATCH: write into the brand guideline, only the given fields. DELETE: start it over (the old one is kept). */
export const PATCH: RequestHandler = async ({ locals, request }) => guideRoute('brand.guide_save', await parseJsonBody(request), locals.user)

export const DELETE: RequestHandler = async ({ locals }) => guideRoute('brand.guide_reset', {}, locals.user)
