import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute, readJson } from '../../../../../../http'
import { MessagesError, toggleReaction } from '../../../../../../service'

/** Toggle the signed-in person's reaction { emoji } (any single emoji); returns the message. */
export const POST: RequestHandler = ({ locals, params, request }) =>
  messagesRoute(locals.user, 'Reacting to a message (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    if (typeof b.emoji !== 'string') throw new MessagesError('invalid', 'emoji is required')
    return { message: await toggleReaction(d, userId, params.id, b.emoji) }
  })
