import { error, json } from '@sveltejs/kit'
import { z } from 'zod'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { handleContactSubmit, liveContactEmit } from '../../../../contact'
import { websiteContext } from '../../../../context'
import { defaultWebsiteStore } from '../../../../store'

/** The core's API error body (`{ error }`, src/lib/server/http/api-error.ts). */
const jsonError = (message: string, status: number): Response => json({ error: message }, { status })

export const GET: RequestHandler = async () => {
  error(405, 'Method not allowed')
}

export const POST: RequestHandler = async (event) => {
  let body: unknown
  try {
    body = await event.request.json()
  } catch {
    return jsonError('Invalid JSON', 400)
  }

  try {
    // Fails loud (500) when the module is not loaded — no silent degradation.
    const result = await handleContactSubmit(body, {
      store: defaultWebsiteStore(),
      emit: liveContactEmit(websiteContext()),
    })
    return json({ id: result.id }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      const issue = err.issues[0]
      const field = issue?.path.join('.')
      return jsonError(
        field ? `${field}: ${issue.message}` : (issue?.message ?? 'Invalid body'),
        400,
      )
    }
    throw err
  }
}
