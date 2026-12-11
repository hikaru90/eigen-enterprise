import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute, readJson } from '../../../../http'
import { MessagesError, setViewing } from '../../../../service'

/** Heartbeat { conversationId | null }: suppresses push while the person is looking at it. */
export const POST: RequestHandler = ({ locals, request }) =>
  messagesRoute(
    locals.user,
    'Telling the server which conversation is open (/api/messages)',
    async (userId, d) => {
      const b = await readJson(request)
      const id = b.conversationId
      if (id !== null && typeof id !== 'string')
        throw new MessagesError('invalid', 'conversationId must be an id or null')
      await setViewing(d, userId, id)
    },
  )
