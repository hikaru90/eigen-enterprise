import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'

/**
 * Memory › What the brain knows › category (Contribute 28d871f5): a client of
 * memory.set_thought_category, run as the signed-in person with their own kernel roles —
 * the same tool the CLI, MCP and the agent use. Failures are explicit errors.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) return json({ error: 'You must be signed in.' }, { status: 401 })
  const role = await getUserRole(locals.user.id)
  if (!role) return json({ error: 'Only members of this company have a Memory here.' }, { status: 403 })
  let body: { thoughtId?: unknown; category?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return json({ error: 'The request body is not JSON.' }, { status: 400 })
  }
  try {
    const kernel = await appKernel()
    const result = await kernel.registry.execute(
      'memory.set_thought_category',
      { thought_id: body.thoughtId, category: body.category },
      { principal: { id: locals.user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
    )
    return json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[capture.category] failed', { userId: locals.user.id, error: message })
    const status =
      err instanceof KernelError ? (err.code === 'invalid_input' ? 400 : err.code === 'permission_denied' ? 403 : 500) : 404
    return json({ error: message }, { status })
  }
}
