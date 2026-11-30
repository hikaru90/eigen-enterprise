import type { RequestHandler } from '$lib/module-kit/types'
import { messagesRoute } from '../../../../../http'
import { presenceStreamResponse } from '../../../../../hub'
import { presenceStreamFor } from '../../../../../presence'
import { MessagesError } from '../../../../../service'

/**
 * Everyone's status and where they are working, live (SSE,
 * plan/phase-multiplayer-presence.md) — the feed every page's shell opens.
 * `event: presence` frames { people, replace }: the whole company on connect,
 * then changes; each person's where filtered for this viewer. Company members
 * only (403 otherwise); the CLI's read is messages.presence.
 */
export const GET: RequestHandler = ({ locals, request }) =>
  messagesRoute(locals.user, 'Opening the live presence feed (/api/messages)', async (userId, d) => {
    const [{ presence }, { liveCoworkerPresence }, { liveWhereDrive }, { typingBoard }] = await Promise.all([
      import('$lib/server/presence'),
      import('$lib/server/coworkers/presence'),
      import('../../../../../live'),
      import('../../../../../typing'),
    ])
    const feed = await presenceStreamFor(d, presence, userId, await liveCoworkerPresence(typingBoard()), await liveWhereDrive())
    if (!feed) throw new MessagesError('forbidden', 'only members of the company see presence')
    return presenceStreamResponse(feed, userId, request.signal)
  })
