import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { setProjectFocus } from '$lib/server/memory/project-focus'

/** Rank one of my active projects (the Projects page's up/down buttons): the same service as memory.set_project_focus. */
export type SetProjectFocusRequest = { afterProjectEntityId?: string | null }
export type SetProjectFocusResponse = { orderedProjectEntityIds: string[] }

export const POST: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) error(401, 'Unauthorized')
  const entityId = event.params.entityId?.trim()
  if (!entityId) error(400, 'Entity id is required')
  let body: SetProjectFocusRequest
  try {
    body = (await event.request.json()) as SetProjectFocusRequest
  } catch {
    error(400, 'Invalid JSON body')
  }
  try {
    const result = await setProjectFocus({ userId: user.id, projectEntityId: entityId, afterProjectEntityId: body.afterProjectEntityId ?? null })
    return json(result satisfies SetProjectFocusResponse)
  } catch (err) {
    if (err instanceof KernelError) error(err.code === 'permission_denied' ? 403 : 400, err.message)
    throw err
  }
}
