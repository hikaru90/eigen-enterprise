import type { MaterialLogo } from '../material/document'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { companyLogoOf, pageHost, pageRefusal } from 'eigen-sdk/official'
import { brandContext } from '../context'
import { MaterialError } from '../material/types'

/**
 * The app-side wiring behind Brand › Material: the company logo (Settings →
 * Company, read by the core's module host: ctx.companyLogo) for the export, and the
 * routes' one error shape. The brand module never reaches into the company profile itself.
 */

/** The current company logo's bytes and type; null when none is set (loud when it is set but missing). */
export async function currentCompanyLogo(): Promise<MaterialLogo | null> {
  return companyLogoOf(brandContext()).current()
}

const STATUS: Record<MaterialError['code'], number> = { not_found: 404, invalid: 400, unavailable: 503, upstream: 502 }

/**
 * A refusal as the routes answer it: MaterialError → its status with
 * `{ message, error, agent }`; a schema failure → 400 naming the field.
 * Null for anything else — a real failure the route rethrows.
 */
export function materialFailure(attempted: string, err: unknown): Response | null {
  if (err instanceof MaterialError) {
    return json({ message: err.message, ...pageHost().errorReport(err, { attempted, plain: () => err.message }) }, { status: STATUS[err.code] })
  }
  if (err instanceof z.ZodError) {
    const issue = err.issues[0]
    const field = issue?.path.join('.')
    const sentence = field ? `${field}: ${issue.message}` : (issue?.message ?? 'Invalid input')
    return json(
      { message: sentence, ...pageRefusal(sentence, { attempted, cause: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }) },
      { status: 400 },
    )
  }
  return null
}
