import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { runViewAccess } from '$lib/server/agent-runs/access'
import { agentRunsSource } from '$lib/server/agent-runs/source'
import { loadAssistantConversation } from '$lib/server/assistant/conversation'
import { ownsChatSession } from '$lib/server/chat/current-conversation'
import { getDb } from '$lib/server/db'

/** Chat session ids are uuids. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The assistant panel's conversation (polish P-1): the current one, or with
 * `?run=<id>` one of the person's own past chats opened again from History
 * (wish b1790492; the same read as assistant.conversation_get), or with
 * `?session=<id>` the person's own chat the panel had open before a reload or
 * a page change (wish d7d763fb). Read-only;
 * new turns go through POST /api/chat with the returned session id.
 */
export const GET: RequestHandler = async ({ locals, fetch, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  const sessionId = url.searchParams.get('session')
  if (sessionId !== null) {
    if (!UUID.test(sessionId))
      return json({ error: `invalid session id: ${sessionId}` }, { status: 400 })
    if (!(await ownsChatSession(getDb(), locals.user.id, sessionId))) {
      return json({ error: `unknown chat session ${sessionId}` }, { status: 404 })
    }
    return json(await loadAssistantConversation(locals.user.id, fetch, sessionId))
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
