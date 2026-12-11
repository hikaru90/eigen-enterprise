import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { markRead } from '../../../../../../service'

export const POST: RequestHandler = ({ locals, params }) =>
  messagesRoute(locals.user, 'Marking a conversation read (/api/messages)', async (userId, d) => {
    const { clearPushes } = await markRead(d, userId, params.id)
    // Read here, gone on every device: the other devices close it and update the badge (wish 0c009f9c).
    if (clearPushes) (await import('../../../../../../live')).pushReadElsewhere(d, userId, params.id)
  })
