import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { runViewAccess } from '$lib/server/agent-runs/access'
import { agentRunsSource } from '$lib/server/agent-runs/source'
import { loadAssistantConversation } from '$lib/server/assistant/conversation'

/**
 * The assistant panel's conversation (polish P-1): the current one, or with
 * `?run=<id>` one of the person's own past chats opened again from History
 * (wish b1790492; the same read as assistant.conversation_get). Read-only;
 * new turns go through POST /api/chat with the returned session id.
 */
export const GET: RequestHandler = async ({ locals, fetch, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  const run = url.searchParams.get('run')
  if (run === null) return json(await loadAssistantConversation(locals.user.id, fetch))
  if (!/^[1-9]\d*$/.test(run)) return json({ error: `invalid run id: ${run}` }, { status: 400 })
  const access = await runViewAccess(locals.user)
  if (!access.ok) return json({ error: access.error }, { status: access.status })
  const session = await agentRunsSource().chatSessionOf(locals.user.id, Number(run))
  if (!session.ok) return json({ error: session.error }, { status: session.status })
  return json(await loadAssistantConversation(locals.user.id, fetch, session.sessionId))
}
