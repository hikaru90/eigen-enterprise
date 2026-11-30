import type { RequestHandler } from '$lib/module-kit/types'
import { messagesRoute } from '../../../../../../http'
import { markRead } from '../../../../../../service'

export const POST: RequestHandler = ({ locals, params }) =>
  messagesRoute(locals.user, 'Marking a conversation read (/api/messages)', (userId, d) =>
    markRead(d, userId, params.id),
  )
