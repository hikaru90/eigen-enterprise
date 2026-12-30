import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'

/**
 * The History tab's search: a client of assistant.conversation_search, run as the signed-in person —
 * no read of its own, so it finds only their own chats.
 * GET ?q=<words>&offset=<n> → the tool's { total, hits, next_offset }.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  const role = await getUserRole(locals.user.id)
  if (!role) return json({ error: 'Only members of this company have chats here.' }, { status: 403 })
  const kernel = await appKernel()
  try {
    return json(
      await kernel.registry.execute(
        'assistant.conversation_search',
        { query: url.searchParams.get('q') ?? '', offset: Number(url.searchParams.get('offset') ?? 0), limit: 20 },
        { principal: { id: locals.user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
      ),
    )
  } catch (err) {
    if (err instanceof KernelError && err.code === 'invalid_input') return json({ error: err.message }, { status: 400 })
    throw err
  }
}
