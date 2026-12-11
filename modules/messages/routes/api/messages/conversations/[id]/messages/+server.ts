import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import {
  messagesRoute,
  readJson,
  stringList,
  voiceClipList,
} from '../../../../../../http'
import {
  listMessages,
  membersWithoutFileAccess,
  MessagesError,
  postMessage,
} from '../../../../../../service'

/** History, newest page first in time order; ?before=<messageId> pages back. */
export const GET: RequestHandler = ({ locals, params, url }) =>
  messagesRoute(locals.user, 'Loading messages (/api/messages)', (userId, d) =>
    listMessages(d, userId, params.id, {
      beforeId: url.searchParams.get('before'),
      limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
    }),
  )

/**
 * Post { body (Markdown), parentId? (a thread reply), replyToId? (the message
 * this one quotes — same conversation only), attachmentIds? (files uploaded
 * via ./attachments), voiceClips? ([{ fileId, durationMs }]: the dictated
 * recording(s) the body was transcribed from, uploaded via ./attachments),
 * fileLinkId? (a Drive file the writer may open, shared as a link: the answer
 * then names membersWithoutAccess) }. DMs, @mentions and thread participants get a
 * push when they are not looking at it.
 */
export const POST: RequestHandler = ({ locals, params, request }) =>
  messagesRoute(locals.user, 'Sending a message (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    if (typeof b.body !== 'string') throw new MessagesError('invalid', 'body is required')
    if (b.parentId !== undefined && b.parentId !== null && typeof b.parentId !== 'string') {
      throw new MessagesError('invalid', 'parentId must be a message id')
    }
    if (b.replyToId !== undefined && b.replyToId !== null && typeof b.replyToId !== 'string') {
      throw new MessagesError('invalid', 'replyToId must be a message id')
    }
    if (b.fileLinkId !== undefined && b.fileLinkId !== null && (typeof b.fileLinkId !== 'string' || b.fileLinkId === '')) {
      throw new MessagesError('invalid', 'fileLinkId must be a Drive file id')
    }
    const fileLinkId = (b.fileLinkId as string | null | undefined) ?? null
    const { message, conversation, parent } = await postMessage(d, userId, params.id, b.body, {
      parentId: (b.parentId as string | null | undefined) ?? null,
      replyToId: (b.replyToId as string | null | undefined) ?? null,
      attachmentIds: stringList(b.attachmentIds, 'attachmentIds'),
      voiceClips: voiceClipList(b.voiceClips),
      fileLinkId,
    })
    const { pushNewMessage } = await import('../../../../../../live')
    pushNewMessage(d, conversation, message)
    if (fileLinkId === null) return { message, parent }
    return { message, parent, membersWithoutAccess: await membersWithoutFileAccess(d, conversation, fileLinkId, userId) }
  })
