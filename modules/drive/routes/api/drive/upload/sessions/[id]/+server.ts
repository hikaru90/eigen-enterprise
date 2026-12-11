import { json } from '@sveltejs/kit'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import {
  formatBytes,
  liveUploadSessions,
  MAX_UPLOAD_PART_BYTES,
  readBodyWithIdleDeadline,
  REQUEST_BODY_IDLE_TIMEOUT_MS,
  requestActor,
  RequestBodyStalledError,
  requestBodyStalledResponse,
  sessionOwner,
  uploadSlots,
  uploadsBusyResponse,
  UploadSessionError,
  uploadSessionErrorResponse,
} from '../../../../../../seam'

const handled = async (run: () => Promise<Response>): Promise<Response> => {
  try {
    return await run()
  } catch (err) {
    if (err instanceof UploadSessionError) return uploadSessionErrorResponse(err)
    if (err instanceof RequestBodyStalledError) return requestBodyStalledResponse()
    throw err
  }
}

/** How many bytes of the file the server has: where a part that broke off resumes. */
export const GET: RequestHandler = (event) =>
  handled(async () => {
    const owner = sessionOwner(requestActor(event))
    const sessions = await liveUploadSessions()
    return json({ received: sessions.received(owner, event.params.id!) }, { headers: { 'cache-control': 'no-store' } })
  })

/**
 * One part (raw bytes) at ?offset= (what the server has; else 409 with
 * `received`). Streamed into the file's one staged file as it arrives; a part
 * that stops sending for 30 s is cut off with 408 and what arrived stays. A
 * part takes one of the process's upload slots (DRIVE_UPLOAD_CONCURRENCY;
 * none free: 429 with Retry-After, before it is read).
 */
export const PUT: RequestHandler = (event) =>
  handled(async () => {
    const owner = sessionOwner(requestActor(event))
    const offset = Number(event.url.searchParams.get('offset'))
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new UploadSessionError('invalid', 'offset: how many bytes of the file were sent before this part.')
    const declared = Number(event.request.headers.get('content-length') ?? 0)
    if (declared > MAX_UPLOAD_PART_BYTES)
      throw new UploadSessionError('too_large', `A part can be at most ${formatBytes(MAX_UPLOAD_PART_BYTES)}; send smaller parts.`)
    const sessions = await liveUploadSessions()
    // Unknown or someone else's session: 404 before a slot is taken or a byte read.
    sessions.received(owner, event.params.id!)
    const release = uploadSlots().take()
    if (!release) return uploadsBusyResponse()
    try {
      const out = await readBodyWithIdleDeadline(
        event.request,
        (r) => {
          if (!r.body) throw new UploadSessionError('invalid', 'Send the part’s bytes as the request body.')
          return sessions.append(owner, event.params.id!, offset, r.body as unknown as AsyncIterable<Uint8Array>)
        },
        { idleMs: REQUEST_BODY_IDLE_TIMEOUT_MS },
      )
      return json(out, { headers: { 'cache-control': 'no-store' } })
    } finally {
      release()
    }
  })

/** Cancels the upload: the session and what it staged go. */
export const DELETE: RequestHandler = (event) =>
  handled(async () => {
    const owner = sessionOwner(requestActor(event))
    const sessions = await liveUploadSessions()
    sessions.close(owner, event.params.id!)
    return json({ ok: true })
  })
