import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../http'
import { listConversations } from '../../../../service'

/** The conversations the signed-in person may see, with unread counts. */
export const GET: RequestHandler = ({ locals }) =>
  messagesRoute(locals.user, 'Listing conversations (/api/messages)', async (userId, d) => ({
    conversations: await listConversations(d, userId),
  }))
