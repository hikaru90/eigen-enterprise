import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { runViewAccess } from '$lib/server/agent-runs/access'
import { agentRunsSource } from '$lib/server/agent-runs/source'
import { loadAssistantConversation } from '$lib/server/assistant/conversation'
import { sessionOfApproval } from '$lib/server/chat/current-conversation'
import { getDb } from '$lib/server/db'

/**
 * The assistant panel's conversation (polish P-1): the current one, or with
 * `?run=<id>` one of the person's own past chats opened again from History
 * (wish b1790492; the same read as assistant.conversation_get), or with
 * `?approval=<id>` the one that raised that approval (the dashboard's Review;
 * the current one when it was raised outside this person's chats). Read-only;
 * new turns go through POST /api/chat with the returned session id.
 */
export const GET: RequestHandler = async ({ locals, fetch, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  const approval = url.searchParams.get('approval')
  if (approval !== null) {
    const sessionId = await sessionOfApproval(getDb(), locals.user.id, approval)
    return json(await loadAssistantConversation(locals.user.id, fetch, sessionId ?? undefined))
  }
  const run = url.searchParams.get('run')
  if (run === null) return json(await loadAssistantConversation(locals.user.id, fetch))
  if (!/^[1-9]\d*$/.test(run)) return json({ error: `invalid run id: ${run}` }, { status: 400 })
  const access = await runViewAccess(locals.user)
  if (!access.ok) return json({ error: access.error }, { status: access.status })
  const session = await agentRunsSource().chatSessionOf(locals.user.id, Number(run))
  if (!session.ok) return json({ error: session.error }, { status: session.status })
  return json(await loadAssistantConversation(locals.user.id, fetch, session.sessionId))
}
