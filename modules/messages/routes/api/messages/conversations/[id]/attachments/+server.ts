import type { RequestHandler } from '$lib/module-kit/types'
import {
  readBodyWithIdleDeadline,
  RequestBodyStalledError,
  requestBodyStalledResponse,
} from '$lib/server/http/body-deadline'
import { messagesRoute } from '../../../../../../http'
import { MessagesError, uploadAttachments } from '../../../../../../service'

/**
 * Upload files to attach (multipart: file × n) into the conversation's Drive
 * folder ("Messages / #channel", created on first use with the channel's
 * access). Each file is checked on its own against the Drive's size limit:
 * { uploaded, errors } — then post the message with the uploaded fileIds.
 */
export const POST: RequestHandler = ({ locals, params, request }) =>
  messagesRoute(locals.user, 'Uploading attachments (/api/messages)', async (userId, d) => {
    let form: FormData
    try {
      form = await readBodyWithIdleDeadline(request, (r) => r.formData())
    } catch (err) {
      // The body stopped sending for 30 s (incident 2026-12-03): aborted, 408 with the sentence.
      if (err instanceof RequestBodyStalledError) return requestBodyStalledResponse()
      throw new MessagesError('invalid', 'send the files as a multipart form')
    }
    const files = form.getAll('file').filter((f): f is File => f instanceof File)
    return uploadAttachments(
      d,
      userId,
      params.id,
      await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          mime: f.type || null,
          bytes: new Uint8Array(await f.arrayBuffer()),
        })),
      ),
    )
  })
