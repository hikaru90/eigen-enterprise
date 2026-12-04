import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { TeamQuestionError } from '$lib/server/memory/team-questions/service'

/**
 * Questions in a DM (wish: "I don't see questions in Messages, for each person"):
 * the DM header shows the open team questions the two asked each other and asks
 * one in place. Messages owns no questions: every read and write runs the
 * memory module's questions.* registry tools as the signed-in person, by name
 * (no module import), the same tools the CLI and the assistant use.
 */
export async function liveRunTool(userId: string, tool: string, input: Record<string, unknown>): Promise<unknown> {
  const { getUserRole, kernelRolesFor } = await import('$lib/server/auth/user-role')
  const role = await getUserRole(userId)
  if (!role) throw new KernelError('permission_denied', 'Only a member of this company asks and answers team questions.')
  const { appKernel } = await import('$lib/server/boot')
  const kernel = await appKernel()
  return kernel.registry.execute(tool, input, {
    principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) },
    requestId: crypto.randomUUID(),
  })
}

const QUESTION_STATUS: Record<TeamQuestionError['code'], number> = {
  invalid: 400,
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  brain_failed: 502,
}

function statusOf(err: unknown): number | null {
  if (err instanceof KernelError) return err.toProblemJson().status
  if (err instanceof TeamQuestionError) return QUESTION_STATUS[err.code]
  return null
}

/** Signed-in only; runs one questions.* tool and answers its output (or the one error shape with the tool's status). */
export async function questionsRoute(
  user: { id: string } | null | undefined,
  attempted: string,
  tool: string,
  input: () => Promise<Record<string, unknown>>,
  shape: (out: unknown) => unknown = (out) => out,
): Promise<Response> {
  if (!user) return json(refusalReport('sign in first', { attempted }), { status: 401 })
  let args: Record<string, unknown> | undefined
  try {
    args = await input()
    return json(shape(await liveRunTool(user.id, tool, args)))
  } catch (err) {
    const report = errorReport(err, {
      attempted,
      tool,
      input: args,
      plain: (e) => (e instanceof Error ? e.message : String(e)),
    })
    const status = statusOf(err)
    if (status === null) console.error('[messages] questions request failed', err)
    return json(report, { status: status ?? 500 })
  }
}
