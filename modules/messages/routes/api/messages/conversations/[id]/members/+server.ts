import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { conversationMembers } from '../../../../../../service'

/** Who is in the conversation (the header's member count and avatars). */
export const GET: RequestHandler = ({ locals, params }) =>
  messagesRoute(locals.user, 'Loading conversation members (/api/messages)', async (userId, d) => ({
    members: await conversationMembers(d, userId, params.id),
  }))
