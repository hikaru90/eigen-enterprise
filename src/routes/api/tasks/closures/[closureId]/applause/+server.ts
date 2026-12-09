import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'

/**
 * Applaud on the task-closure toast (plan/phase-projects-gtd.md "Delivery of toasts"): a client of
 * tasks.applaud (POST) / tasks.unapplaud (DELETE), run as the signed-in person with their own
 * kernel roles — the same tools the CLI, MCP and the agent use. Answers { applause }.
 */
async function run(locals: App.Locals, tool: 'tasks.applaud' | 'tasks.unapplaud', closureId: string) {
  if (!locals.user) return json({ error: 'You must be signed in.' }, { status: 401 })
  const role = await getUserRole(locals.user.id)
  if (!role) return json({ error: 'Only members of this company can applaud.' }, { status: 403 })
  try {
    const kernel = await appKernel()
    return json(
      await kernel.registry.execute(
        tool,
        { closure_id: closureId },
        { principal: { id: locals.user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
      ),
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[${tool}] failed`, { userId: locals.user.id, error: message })
    const status =
      err instanceof KernelError
        ? err.code === 'invalid_input'
          ? 400
          : err.code === 'permission_denied'
            ? 403
            : err.code === 'data_not_found'
              ? 404
              : 500
        : 500
    return json({ error: message }, { status })
  }
}

export const POST: RequestHandler = ({ locals, params }) => run(locals, 'tasks.applaud', params.closureId)
export const DELETE: RequestHandler = ({ locals, params }) => run(locals, 'tasks.unapplaud', params.closureId)
