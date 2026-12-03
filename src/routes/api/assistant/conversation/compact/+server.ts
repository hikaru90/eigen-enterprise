import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { runViewAccess } from '$lib/server/agent-runs/access'
import { agentRunsSource } from '$lib/server/agent-runs/source'
import { refusalReport } from '$lib/server/errors/report'

const body = z.object({ sessionId: z.string().uuid() }).strict()

/**
 * The chat's "Compact" button (wish e4b3ffab): the same effect as the registry tool
 * assistant.conversation_compact — older turns of the person's own chat become a summary in
 * the agent's context; the transcript keeps every message.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  const attempted = 'Compacting the assistant conversation'
  const refuse = (sentence: string, status: number, cause?: string) =>
    json(
      refusalReport(sentence, {
        attempted,
        ...(cause ? { cause } : {}),
        nextSteps: [
          'The compaction was refused by POST /api/assistant/conversation/compact (src/routes/api/assistant/conversation/compact/+server.ts); the HTTP status and the sentence say why.',
        ],
      }),
      { status },
    )
  const access = await runViewAccess(locals.user)
  if (!access.ok) return refuse(access.error, access.status)
  let raw: unknown
  try {
    raw = await request.json()
  } catch (err) {
    return refuse('Request body must be JSON.', 400, err instanceof Error ? err.message : String(err))
  }
  const parsed = body.safeParse(raw)
  if (!parsed.success) return refuse('A chat session id (sessionId) is needed.', 400)
  const result = await agentRunsSource().compact(access.userId, parsed.data.sessionId)
  if (!result.ok) return refuse(result.error, result.status)
  return json({ outcome: result.outcome })
}
