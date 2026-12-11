import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { describe, expect, it, vi } from 'vitest'
// Error reports and refusals are the page host's (seam.ts): the test kernel's stand-ins.
bindTestPageHost()
bindTestPageActions()

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown } }))
vi.mock('../../../../../../seam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../../seam')>()
  // A 50 ms body idle deadline instead of 30 s, so the stall case runs fast.
  return { ...actual, driveService: async () => holder.drive, REQUEST_BODY_IDLE_TIMEOUT_MS: 50 }
})

const { GET, PUT } = await import('./+server')

describe('GET /api/drive/files/[id]/content', () => {
  it('downloads source bytes with their explicit binary MIME type', async () => {
    const bytes = Uint8Array.of(0, 255, 1, 2, 3)
    holder.drive = {
      readFile: vi.fn(async () => ({
        file: { id: 'png-1', name: 'pixel.png', mime: 'image/png' },
        bytes,
      })),
    }
    const response = await GET({
      locals: { user: { id: 'alice' } },
      params: { id: 'png-1' },
      url: new URL('http://localhost/api/drive/files/png-1/content?download=1'),
    } as never)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''pixel.png")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
  })
})

describe('PUT /api/drive/files/[id]/content: refused early when too large', () => {
  const put = (body: BodyInit, headers: Record<string, string>) =>
    PUT({
      locals: { user: { id: 'alice' } },
      params: { id: 'f-1' },
      url: new URL('http://localhost/api/drive/files/f-1/content'),
      request: new Request('http://localhost/api/drive/files/f-1/content', { method: 'PUT', body, headers, duplex: 'half' } as RequestInit),
    } as never)

  it('a Content-Length over the limit is 413 before the body is read', async () => {
    const writeBytes = vi.fn()
    holder.drive = { writeBytes, maxUploadBytes: 100 }
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull() { read = true } }, { highWaterMark: 0 })
    const res = await put(body, { 'content-length': '5000' })
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ code: 'too_large' })
    expect(read).toBe(false)
    expect(writeBytes).not.toHaveBeenCalled()
  })

  it('the bytes within the limit reach the service as they came', async () => {
    const writeBytes = vi.fn(async () => ({ ok: true }))
    holder.drive = { writeBytes, maxUploadBytes: 100 }
    const res = await put(Uint8Array.of(1, 2, 3), { 'content-length': '3' })
    expect(res.status).toBe(200)
    expect([...(writeBytes.mock.calls[0] as unknown as [unknown, unknown, Uint8Array])[2]]).toEqual([1, 2, 3])
  })

  it('a body that stops sending is aborted with 408 and the plain sentence (incident 2026-12-03)', async () => {
    const writeBytes = vi.fn()
    holder.drive = { writeBytes, maxUploadBytes: 100 }
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(Uint8Array.of(1, 2))
      },
    })
    const res = await put(body, {})
    expect(res.status).toBe(408)
    expect(await res.json()).toMatchObject({ code: 'body_stalled' })
    expect(writeBytes).not.toHaveBeenCalled()
  })
})
