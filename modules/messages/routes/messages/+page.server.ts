import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from '$lib/module-kit/types'
import { resolveMaxUploadBytes } from '$lib/server/drive-files/limits'
import { listConversations, REACTION_EMOJI } from '../../service'

/**
 * /messages (phase-workspace C1): the person's channels and DMs with unread
 * counts, the pickers' people and groups, and the event id the page loaded
 * at — the live stream resumes from it so nothing committed in between is lost.
 */
export const load = (async ({ locals, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const { messagesDeps } = await import('../../live')
  const d = await messagesDeps()
  const cursor = await d.store.latestEventId()
  const [conversations, people, groups, role] = await Promise.all([
    listConversations(d, locals.user.id),
    d.directory.listPeople(),
    d.access.listGroups(),
    d.directory.role(locals.user.id),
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
  }
}) satisfies PageServerLoad
