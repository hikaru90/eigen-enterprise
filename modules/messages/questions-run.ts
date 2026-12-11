import { json } from '@sveltejs/kit'
import { pageHost, pageRefusal, teamQuestionErrorCode, toolError, toolErrorStatus, type TeamQuestionErrorCode } from 'eigen-sdk/official'

/**
 * Questions in a DM (wish: "I don't see questions in Messages, for each person"):
 * the DM header shows the open team questions the two asked each other and asks
 * one in place. Messages owns no questions: every read and write runs the
 * memory module's questions.* registry tools as the signed-in person, by name
 * (no module import), the same tools the CLI and the assistant use.
 */
export async function liveRunTool(userId: string, tool: string, input: Record<string, unknown>): Promise<unknown> {
  const host = pageHost()
  const member = await host.member(userId)
  if (!member) throw toolError('permission_denied', 'Only a member of this company asks and answers team questions.')
  return host.run(tool, input, {
    principal: { id: userId, kind: 'human', roles: member.roles },
    requestId: crypto.randomUUID(),
  })
}

const QUESTION_STATUS: Record<TeamQuestionErrorCode, number> = {
  invalid: 400,
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  brain_failed: 502,
}

function statusOf(err: unknown): number | null {
  const refused = toolErrorStatus(err)
  if (refused !== null) return refused
  const question = teamQuestionErrorCode(err)
  return question === null ? null : QUESTION_STATUS[question]
}

/** Signed-in only; runs one questions.* tool and answers its output (or the one error shape with the tool's status). */
export async function questionsRoute(
  user: { id: string } | null | undefined,
  attempted: string,
  tool: string,
  input: () => Promise<Record<string, unknown>>,
  shape: (out: unknown) => unknown = (out) => out,
): Promise<Response> {
  if (!user) return json(pageRefusal('sign in first', { attempted }), { status: 401 })
  let args: Record<string, unknown> | undefined
  try {
    args = await input()
    return json(shape(await liveRunTool(user.id, tool, args)))
  } catch (err) {
    const report = pageHost().errorReport(err, {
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
