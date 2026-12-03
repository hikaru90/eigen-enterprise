import { describe, expect, it, vi } from 'vitest'
import { DriveError, UploadConflictError } from '../../../../seam'

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown } }))
vi.mock('../../../../seam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../seam')>()
  // A 50 ms body idle deadline instead of 30 s, so the stall case runs fast.
  return { ...actual, driveService: async () => holder.drive, REQUEST_BODY_IDLE_TIMEOUT_MS: 50 }
})

const { POST } = await import('./+server')

function post(fields: Array<[string, string | File]>) {
  const form = new FormData()
  for (const [k, v] of fields) form.append(k, v)
  return POST({
    locals: { user: { id: 'alice' } },
    url: new URL('http://localhost/api/drive/upload'),
    request: new Request('http://localhost/api/drive/upload', { method: 'POST', body: form }),
  } as never)
}
const file = (name: string) => new File(['hi'], name, { type: 'text/plain' })

describe('POST /api/drive/upload: a name already in the folder (bug f45acdef)', () => {
  it('needs the decision: no onConflict (or an unknown one) is refused before anything lands', async () => {
    const upload = vi.fn()
    holder.drive = { upload, maxUploadBytes: 1 << 20 }
    for (const fields of [[['file', file('a.txt')]], [['file', file('a.txt')], ['onConflict', 'overwrite']]] as Array<Array<[string, string | File]>>) {
      const res = await post(fields)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid', error: 'Say what to do when a file of that name is already there: onConflict replace, keep_both or fail.' })
    }
    expect(upload).not.toHaveBeenCalled()
  })

  it('passes the decision to the service and reports a clash per file, with the existing file, next to what landed', async () => {
    const existing = { type: 'file', id: 'f-1', name: 'a.txt' }
    const upload = vi.fn(async (_actor: unknown, _folder: unknown, f: { name: string }) => {
      if (f.name === 'a.txt') throw new UploadConflictError('“a.txt” already exists in Reports.', existing as never)
      if (f.name === 'big.bin') throw new DriveError('too_large', '“big.bin” is too large.')
      return { type: 'file', id: 'f-2', name: f.name, outcome: 'created' }
    })
    holder.drive = { upload, maxUploadBytes: 1 << 20 }
    const res = await post([
      ['folderId', 'reports'],
      ['onConflict', 'fail'],
      ['file', file('a.txt')],
      ['file', file('b.txt')],
      ['file', file('big.bin')],
    ])
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      uploaded: [{ type: 'file', id: 'f-2', name: 'b.txt', outcome: 'created' }],
      errors: ['“big.bin” is too large.'],
      conflicts: [{ name: 'a.txt', error: '“a.txt” already exists in Reports.', existing }],
    })
    expect(upload.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      ['reports', 'fail'],
      ['reports', 'fail'],
      ['reports', 'fail'],
    ])
  })

  it('replace and keep_both go through as asked', async () => {
    const upload = vi.fn(async () => ({ type: 'file', id: 'f-1', name: 'a.txt', outcome: 'replaced' }))
    holder.drive = { upload, maxUploadBytes: 1 << 20 }
    const res = await post([
      ['onConflict', 'replace'],
      ['file', file('a.txt')],
    ])
    expect(await res.json()).toMatchObject({ uploaded: [{ outcome: 'replaced' }], conflicts: [] })
    expect(upload.mock.calls[0]![1]).toBeNull()
    expect(upload.mock.calls[0]![3]).toBe('replace')
  })
})

describe('POST /api/drive/upload: lean (upload speed)', () => {
  const rawPost = (body: BodyInit, headers: Record<string, string>) =>
    POST({
      locals: { user: { id: 'alice' } },
      url: new URL('http://localhost/api/drive/upload'),
      request: new Request('http://localhost/api/drive/upload', { method: 'POST', body, headers, duplex: 'half' } as RequestInit),
    } as never)

  it('refuses a body over the upload limit by its Content-Length (413, the size sentence) before reading it', async () => {
    const upload = vi.fn()
    holder.drive = { upload, maxUploadBytes: 1000 }
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull() { read = true } }, { highWaterMark: 0 })
    const res = await rawPost(body, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(10 * 1024 * 1024) })
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ code: 'too_large', error: expect.stringMatching(/at most 1000 B/) })
    expect(read).toBe(false)
    expect(upload).not.toHaveBeenCalled()
  })

  it('passes each file once as its bytes, contract unchanged', async () => {
    const upload = vi.fn(async (_a: unknown, _f: unknown, f: { name: string; bytes: Uint8Array }) => ({ type: 'file', id: 'f-1', name: f.name, outcome: 'created', size: f.bytes.byteLength }))
    holder.drive = { upload, maxUploadBytes: 1 << 20 }
    const form = new FormData()
    form.append('onConflict', 'fail')
    form.append('file', new File([new Uint8Array(50_000).fill(7)], 'a.bin', { type: 'application/octet-stream' }))
    const res = await rawPost(form, {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ uploaded: [{ type: 'file', id: 'f-1', name: 'a.bin', outcome: 'created', size: 50_000 }], errors: [], conflicts: [] })
    expect(upload.mock.calls[0]![2]).toMatchObject({ name: 'a.bin', mime: 'application/octet-stream' })
  })

  it('a body that stops sending is aborted (408, the plain sentence) instead of waiting forever (incident 2026-12-03)', async () => {
    const upload = vi.fn()
    holder.drive = { upload, maxUploadBytes: 1 << 20 }
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('--x\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n\r\nhalf'))
      },
      cancel() {
        cancelled = true
      },
    })
    const res = await rawPost(body, { 'content-type': 'multipart/form-data; boundary=x' })
    expect(res.status).toBe(408)
    expect(await res.json()).toEqual({
      error: 'The upload stopped sending data for 30 seconds, so it was cancelled; try again.',
      code: 'body_stalled',
    })
    expect(cancelled).toBe(true)
    expect(upload).not.toHaveBeenCalled()
  })

  it('a body that is not a multipart form is refused as before', async () => {
    holder.drive = { upload: vi.fn(), maxUploadBytes: 1000 }
    const res = await rawPost('{}', { 'content-type': 'application/json' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'invalid', error: 'Send the files as a multipart form.' })
  })
})
