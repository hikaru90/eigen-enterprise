import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { embedsOf, resolveMaxUploadBytes } from 'eigen-sdk/official'
import { CALL_BUTTON_EMBED } from 'eigen-sdk/official/published/calls/embeds'
import { messagesContext } from '../../context'
import { listConversations, REACTION_EMOJI } from '../../service'

/**
 * /messages (phase-workspace C1): the person's channels and DMs with unread
 * counts, the pickers' people and groups, and the event id the page loaded
 * at — the live stream resumes from it so nothing committed in between is lost.
 * The header's call button is Calls' embed `calls.call-button` (Messages never imports Calls): null
 * while Calls is not loaded or switched off (no button, as before); a Calls without that embed throws.
 */
export const load = (async (event) => {
  const { locals, parent } = event
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const { messagesDeps } = await import('../../live')
  const d = await messagesDeps()
  const cursor = await d.store.latestEventId()
  const [conversations, people, groups, role, callButton] = await Promise.all([
    listConversations(d, locals.user.id),
    d.directory.listPeople(),
    d.access.listGroups(),
    d.directory.role(locals.user.id),
    embedsOf(messagesContext()).load(event, CALL_BUTTON_EMBED),
  ])
  return {
    me: locals.user.id,
    /** Owner/admin may delete any channel message (moderation); the server checks again. */
    moderator: role === 'owner' || role === 'admin',
    reactionEmoji: [...REACTION_EMOJI],
    maxUploadBytes: resolveMaxUploadBytes(process.env),
    cursor,
    conversations,
    people,
    groups: groups.map((g) => ({ id: g.id, name: g.name })),
    callButton,
  }
}) satisfies PageServerLoad
