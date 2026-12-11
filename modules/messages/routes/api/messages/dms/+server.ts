import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute, readJson, stringList } from '../../../../http'
import { openDm } from '../../../../service'

/** Open (or find) the DM with exactly these people: { userIds }. */
export const POST: RequestHandler = ({ locals, request }) =>
  messagesRoute(locals.user, 'Starting a direct message (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    return { conversation: await openDm(d, userId, stringList(b.userIds, 'userIds')) }
  })
