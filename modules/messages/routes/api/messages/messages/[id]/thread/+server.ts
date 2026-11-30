import type { RequestHandler } from '$lib/module-kit/types'
import { messagesRoute } from '../../../../../../http'
import { listThread } from '../../../../../../service'

/** A thread: { parent, replies } (oldest first). */
export const GET: RequestHandler = ({ locals, params }) =>
  messagesRoute(locals.user, 'Opening a thread (/api/messages)', (userId, d) =>
    listThread(d, userId, params.id),
  )
