import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { json } from '@sveltejs/kit'
import type { MyAiUsageOutput } from '$lib/kernel/member-ai-cap-tools'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'

/**
 * One of the signed-in person's replies, what it cost so far (plan/reply-cost-complete.md): the
 * chat reads it again while background work the reply set off still runs. A client of
 * settings.my_ai_usage {reply_message_id}, run as them — no read of its own.
 * GET ?message=<the reply's chat message id> → { reply: ReplyCost | null }.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  const role = await getUserRole(locals.user.id)
  if (!role) return json({ error: 'Only members of this company have AI usage here.' }, { status: 403 })
  const message = url.searchParams.get('message')
  if (!message) return json({ error: 'Name the reply: ?message=<its message id>.' }, { status: 400 })
  const kernel = await appKernel()
  try {
    const out = (await kernel.registry.execute(
      'settings.my_ai_usage',
      { reply_message_id: message },
      { principal: { id: locals.user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
    )) as MyAiUsageOutput
    return json({ reply: out.reply ?? null })
  } catch (err) {
    // No such reply of theirs (or not a message id): the tool says so.
    if (err instanceof KernelError && err.code === 'invalid_input') return json({ error: err.message }, { status: 404 })
    throw err
  }
}
