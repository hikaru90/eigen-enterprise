import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { searchMessages } from '../../../../../../search'
import { MessagesError } from '../../../../../../service'

/** Search this conversation (?q=…): keyword + semantic hits; the UI client of messages.search. */
export const GET: RequestHandler = ({ locals, params, url }) =>
  messagesRoute(locals.user, 'Searching a conversation (/api/messages)', (userId, d) => {
    const q = url.searchParams.get('q')
    if (q === null) throw new MessagesError('invalid', 'q is required')
    return searchMessages(d, userId, params.id, q)
  })
