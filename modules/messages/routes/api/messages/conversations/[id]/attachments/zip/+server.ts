import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../../http'
import { messageFiles, MessagesError, readMessageFile } from '../../../../../../../service'
import { uniqueNames, zipFileName, zipStream } from '../../../../../../../zip'

/**
 * GET ?message=<id>: all of a message's files in one zip ("Download all", wish
 * 6d0f6655; the registry's messages.download_all gives this link). Only to people
 * who may see the conversation (anyone else: 404), only the files the Drive lets
 * the reader open (each read AS them), names made unique, streamed one file at a time.
 */
export const GET: RequestHandler = ({ locals, params, url }) =>
  messagesRoute(locals.user, 'Downloading a message’s files (/api/messages)', async (userId, d) => {
    const messageId = url.searchParams.get('message')
    if (!messageId) throw new MessagesError('invalid', 'message: the id of the message whose files to download')
    const { conversationId, files } = await messageFiles(d, userId, messageId)
    if (conversationId !== params.id) throw new MessagesError('not_found', 'message not found')
    const open = files.filter((f) => f.canOpen)
    if (open.length === 0) throw new MessagesError('not_found', 'this message has no files you may open')
    const names = uniqueNames(open.map((f) => f.name))
    const stream = zipStream(
      open.map((f, i) => ({ name: names[i]!, read: () => readMessageFile(d, userId, f.fileId) })),
    )
    return new Response(stream, {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${zipFileName(messageId)}"`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    })
  })
