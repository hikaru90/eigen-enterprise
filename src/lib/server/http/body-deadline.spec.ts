import { describe, expect, it } from 'vitest'
import {
  readBodyWithIdleDeadline,
  REQUEST_BODY_STALLED_SENTENCE,
  RequestBodyStalledError,
  requestBodyStalledResponse,
} from './body-deadline'

const enc = new TextEncoder()

function streamingRequest(stream: ReadableStream<Uint8Array>, contentType = 'application/octet-stream'): Request {
  return new Request('http://localhost/api/drive/upload', {
    method: 'POST',
    body: stream,
    headers: { 'content-type': contentType },
    duplex: 'half',
  } as RequestInit)
}

describe('readBodyWithIdleDeadline (request body stall deadline, incident 2026-12-03)', () => {
  it('aborts a body that stops sending: RequestBodyStalledError after the idle deadline, the source stream is cancelled', async () => {
    let cancelled: unknown = null
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('half a body'))
      },
      cancel(reason) {
        cancelled = reason
      },
    })
    const started = Date.now()
    const err = await readBodyWithIdleDeadline(streamingRequest(stream), (r) => r.arrayBuffer(), { idleMs: 80 }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(RequestBodyStalledError)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(cancelled).toBeInstanceOf(RequestBodyStalledError)
  })

  it('a slow but steady body (each chunk inside the deadline, the whole longer than it) is read in full', async () => {
    let n = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 40))
        if (n++ < 5) c.enqueue(enc.encode('x'))
        else c.close()
      },
    })
    const body = await readBodyWithIdleDeadline(streamingRequest(stream), (r) => r.text(), { idleMs: 100 })
    expect(body).toBe('xxxxx')
  })

  it('passes a multipart form through unchanged, and other parse failures stay what they were', async () => {
    const form = new FormData()
    form.append('onConflict', 'fail')
    form.append('file', new File(['hi'], 'a.txt', { type: 'text/plain' }))
    const req = new Request('http://localhost/x', { method: 'POST', body: form })
    const parsed = await readBodyWithIdleDeadline(req, (r) => r.formData(), { idleMs: 1000 })
    expect(parsed.get('onConflict')).toBe('fail')
    expect((parsed.get('file') as File).name).toBe('a.txt')

    const notForm = new Request('http://localhost/x', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    })
    const err = await readBodyWithIdleDeadline(notForm, (r) => r.formData(), { idleMs: 1000 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
  })

  it('the 408 answer carries the plain sentence', async () => {
    const res = requestBodyStalledResponse()
    expect(res.status).toBe(408)
    expect(await res.json()).toEqual({ error: REQUEST_BODY_STALLED_SENTENCE, code: 'body_stalled' })
  })
})
