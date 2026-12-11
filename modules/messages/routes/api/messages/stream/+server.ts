import { json } from '@sveltejs/kit'
import { presenceOf } from 'eigen-sdk/official'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesStreamResponse, parseLastEventId } from '../../../../hub'

/**
 * The signed-in person's live feed (SSE): new/edited/deleted messages,
 * new conversations and read-state, only for conversations they may see —
 * and, for company members, everyone's presence (`event: presence`; AI
 * co-workers from facts, never a heartbeat) and who is typing where
 * (`event: typing`, Contribute 14aea69d). Presence carries where each person
 * is, filtered for this viewer (plan/phase-multiplayer-presence.md).
 * Resumes from Last-Event-ID (browser reconnect) or ?after=<id> (first
 * connect, the id the page loaded at).
 */
export const GET: RequestHandler = async ({ locals, request, url }) => {
  if (!locals.user) return json({ error: 'sign in first' }, { status: 401 })
  const { messagesDeps, messagesHub, liveWhereDrive } = await import('../../../../live')
  const { presenceStreamFor } = await import('../../../../presence')
  const [hub, d] = await Promise.all([messagesHub(), messagesDeps()])
  const resume = parseLastEventId(request.headers.get('last-event-id')) ?? parseLastEventId(url.searchParams.get('after'))
  const { messagesContext } = await import('../../../../context')
  const tracker = () => presenceOf(messagesContext()).tracker()
  const [{ coworkerPresenceVia }, { typingBoard, typingStreamFor }] = await Promise.all([
    import('../../../../coworker-presence'),
    import('../../../../typing'),
  ])
  const feed = await presenceStreamFor(d, tracker, locals.user.id, coworkerPresenceVia(typingBoard()), await liveWhereDrive())
  const typing = typingStreamFor(d, typingBoard(), locals.user.id)
  return messagesStreamResponse(hub, locals.user.id, resume, request.signal, feed, typing)
}
