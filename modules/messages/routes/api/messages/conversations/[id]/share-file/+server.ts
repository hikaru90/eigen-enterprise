import type { RequestHandler } from '$lib/module-kit/types'
import { messagesRoute, readJson } from '../../../../../../http'
import { MessagesError, shareFile } from '../../../../../../service'

/**
 * Share a Drive file as a link here (wish 80e2808a; the UI client of messages.share_file):
 * { fileId, text?, shareWithMissing? }. Answers { posted: false, file, missing } when people in
 * the chat cannot open the file and shareWithMissing was not decided; else { posted: true, message }.
 */
export const POST: RequestHandler = ({ locals, params, request }) =>
  messagesRoute(locals.user, 'Sharing a Drive file in a conversation (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    if (typeof b.fileId !== 'string' || b.fileId === '') throw new MessagesError('invalid', 'fileId is required')
    if (b.text !== undefined && typeof b.text !== 'string') throw new MessagesError('invalid', 'text must be a string')
    if (b.shareWithMissing !== undefined && typeof b.shareWithMissing !== 'boolean') {
      throw new MessagesError('invalid', 'shareWithMissing must be true or false')
    }
    const out = await shareFile(d, userId, params.id, b.fileId, {
      text: b.text as string | undefined,
      shareWithMissing: b.shareWithMissing as boolean | undefined,
    })
    if (!out.posted) return out
    const { pushNewMessage } = await import('../../../../../../live')
    pushNewMessage(d, out.conversation, out.message)
    return { posted: true, message: out.message, sharedWith: out.sharedWith }
  })
