import { json } from '@sveltejs/kit'

/** An upload body that delivers no bytes for this long is aborted (incident 2026-12-03, P0 step 4). */
export const REQUEST_BODY_IDLE_TIMEOUT_MS = 30_000

/** The sentence a person sees when their upload stopped sending (HTTP 408). */
export const REQUEST_BODY_STALLED_SENTENCE =
  'The upload stopped sending data for 30 seconds, so it was cancelled; try again.'

/** The request body delivered no bytes within the idle deadline; its stream was cancelled. */
export class RequestBodyStalledError extends Error {
  readonly idleMs: number
  constructor(idleMs: number) {
    super(`the request body sent no data for ${idleMs} ms`)
    this.name = 'RequestBodyStalledError'
    this.idleMs = idleMs
  }
}

/**
 * Reads a request body with `read` (`r => r.formData()`, `r => r.arrayBuffer()`, …), aborting it
 * when the client sends nothing for `idleMs`: the body stream is cancelled (the adapter drops the
 * socket, and what was buffered so far is garbage) and RequestBodyStalledError is thrown. The idle
 * clock runs only while the reader waits on the client, so a slow parser never counts as a stall.
 * Never trusts the client to finish: a stalled body used to wait forever (the 2026-12-03 outage).
 */
export async function readBodyWithIdleDeadline<T>(
  request: Request,
  read: (request: Request) => Promise<T>,
  { idleMs = REQUEST_BODY_IDLE_TIMEOUT_MS }: { idleMs?: number } = {},
): Promise<T> {
  if (!request.body) return read(request)
  const source = request.body.getReader()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stalled = false

  const guarded = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        timer = setTimeout(() => {
          stalled = true
          const err = new RequestBodyStalledError(idleMs)
          controller.error(err)
          source.cancel(err).catch(() => {})
        }, idleMs)
        try {
          const { done, value } = await source.read()
          clearTimeout(timer)
          if (stalled) return
          if (done) controller.close()
          else controller.enqueue(value)
        } catch (err) {
          clearTimeout(timer)
          if (!stalled) controller.error(err)
        }
      },
      cancel(reason) {
        clearTimeout(timer)
        return source.cancel(reason)
      },
    },
    { highWaterMark: 0 },
  )

  const wrapped = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: guarded,
    duplex: 'half',
  } as RequestInit)
  try {
    return await read(wrapped)
  } catch (err) {
    if (stalled) throw new RequestBodyStalledError(idleMs)
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** The 408 answer for a stalled body: the plain sentence (and a code for clients that branch on it). */
export function requestBodyStalledResponse(): Response {
  return json({ error: REQUEST_BODY_STALLED_SENTENCE, code: 'body_stalled' }, { status: 408 })
}
