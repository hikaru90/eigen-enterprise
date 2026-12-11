import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { fileLinkAccess } from '../../../../../../service'

/** The Drive files a message shares as links: { files: [{ fileId, canOpen, membersWithoutAccess }] } (messages.file_access). */
export const GET: RequestHandler = ({ locals, params }) =>
  messagesRoute(locals.user, 'Checking who may open a shared file (/api/messages)', async (userId, d) => ({
    files: await fileLinkAccess(d, userId, params.id),
  }))
