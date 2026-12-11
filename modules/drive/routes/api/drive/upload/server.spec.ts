import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { readdirSync, statSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { diskBlobStore } from 'eigen-sdk/official/test-kernel'
import { type StagedBlob, type StagingBlobStore } from 'eigen-sdk/official'
import { sha256Hex } from 'eigen-sdk/official/blob-hash'
import { DriveError, UploadConflictError } from '../../../../seam'
import { createUploadSlots, type UploadSlots } from '../../../../upload-stream'
// Error reports and refusals are the page host's (seam.ts): the test kernel's stand-ins.
bindTestPageHost()
bindTestPageActions()

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown, slots: null as unknown } }))
vi.mock('../../../../seam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../seam')>()
  // A 50 ms body idle deadline instead of 30 s, so the stall case runs fast.
  return {
    ...actual,
    driveService: async () => holder.drive,
    uploadSlots: () => holder.slots as UploadSlots,
    REQUEST_BODY_IDLE_TIMEOUT_MS: 50,
  }
})

const { POST } = await import('./+server')

let dir = ''
let blobs: StagingBlobStore
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'drive-upload-route-'))
  blobs = diskBlobStore(dir, Buffer.alloc(32, 7))
  holder.slots = createUploadSlots(4)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

type Staged = { name: string; staged: StagedBlob; mime: string | null }
/** A Drive whose upload is `upload` and whose staging is the real blob store's (on disk). */
const drive = (upload: (actor: unknown, folder: unknown, f: Staged, on: unknown) => Promise<unknown>, maxUploadBytes = 1 << 20) => {
  const fn = vi.fn(upload)
  holder.drive = { upload: fn, maxUploadBytes, stageUpload: (s: AsyncIterable<Uint8Array>) => blobs.stage(s) }
  return fn
}
const staging = () => readdir(join(dir, 'staging')).catch(() => [] as string[])

function post(fields: Array<[string, string | File]>) {
  const form = new FormData()
  for (const [k, v] of fields) form.append(k, v)
  return POST({
    locals: { user: { id: 'alice' } },
    url: new URL('http://localhost/api/drive/upload'),
    request: new Request('http://localhost/api/drive/upload', { method: 'POST', body: form }),
  } as never)
}
const rawPost = (body: BodyInit, headers: Record<string, string>) =>
  POST({
    locals: { user: { id: 'alice' } },
    url: new URL('http://localhost/api/drive/upload'),
    request: new Request('http://localhost/api/drive/upload', { method: 'POST', body, headers, duplex: 'half' } as RequestInit),
  } as never)
const file = (name: string) => new File(['hi'], name, { type: 'text/plain' })

describe('POST /api/drive/upload: a name already in the folder (bug f45acdef)', () => {
  it('needs the decision: no onConflict (or an unknown one) is refused before anything lands', async () => {
    const upload = drive(async () => ({}))
    for (const fields of [[['file', file('a.txt')]], [['file', file('a.txt')], ['onConflict', 'overwrite']]] as Array<Array<[string, string | File]>>) {
      const res = await post(fields)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid', error: 'Say what to do when a file of that name is already there: onConflict replace, keep_both or fail.' })
    }
    expect(upload).not.toHaveBeenCalled()
    expect(await staging()).toEqual([])
  })

  it('passes the decision to the service and reports a clash per file, with the existing file, next to what landed', async () => {
    const existing = { type: 'file', id: 'f-1', name: 'a.txt' }
    const upload = drive(async (_actor, _folder, f) => {
      if (f.name === 'a.txt') throw new UploadConflictError('“a.txt” already exists in Reports.', existing as never)
      if (f.name === 'big.bin') throw new DriveError('too_large', '“big.bin” is too large.')
      return { type: 'file', id: 'f-2', name: f.name, outcome: 'created' }
    })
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
    // Nothing the service turned down stays staged.
    expect(await staging()).toEqual([])
  })

  it('replace and keep_both go through as asked', async () => {
    const upload = drive(async () => ({ type: 'file', id: 'f-1', name: 'a.txt', outcome: 'replaced' }))
    const res = await post([
      ['onConflict', 'replace'],
      ['file', file('a.txt')],
    ])
    expect(await res.json()).toMatchObject({ uploaded: [{ outcome: 'replaced' }], conflicts: [] })
    expect(upload.mock.calls[0]![1]).toBeNull()
    expect(upload.mock.calls[0]![3]).toBe('replace')
  })
})

describe('POST /api/drive/upload: streamed to disk (incident 2026-12-03, step 6)', () => {
  it('refuses a body over the upload limit by its Content-Length (413, the size sentence) before reading it', async () => {
    const upload = drive(async () => ({}), 1000)
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull() { read = true } }, { highWaterMark: 0 })
    const res = await rawPost(body, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(10 * 1024 * 1024) })
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ code: 'too_large', error: expect.stringMatching(/at most 1000 B/) })
    expect(read).toBe(false)
    expect(upload).not.toHaveBeenCalled()
  })

  it('hands each file to Drive staged on disk (never as bytes), with its exact name and type; empty files too', async () => {
    const seen: Array<{ name: string; mime: string | null; size: number; sha: string; bytes: boolean }> = []
    drive(async (_a, _f, f) => {
      seen.push({ name: f.name, mime: f.mime, size: f.staged.size, sha: f.staged.sha256, bytes: 'bytes' in f })
      await f.staged.commit()
      return { type: 'file', id: `id-${seen.length}`, name: f.name, outcome: 'created' }
    })
    const cad = new Uint8Array(50_000).fill(7)
    const form = new FormData()
    form.append('onConflict', 'fail')
    form.append('file', new File([cad], 'Grundriß – Stufe 2.dwg', { type: 'application/octet-stream' }))
    form.append('file', new File([], 'empty.step', { type: '' }))
    const res = await rawPost(form, {})
    expect(res.status).toBe(200)
    expect((await res.json()).uploaded).toHaveLength(2)
    expect(seen).toEqual([
      { name: 'Grundriß – Stufe 2.dwg', mime: 'application/octet-stream', size: 50_000, sha: sha256Hex(cad), bytes: false },
      { name: 'empty.step', mime: 'application/octet-stream', size: 0, sha: sha256Hex(new Uint8Array(0)), bytes: false },
    ])
    expect(Buffer.from(await blobs.get(sha256Hex(cad))).equals(Buffer.from(cad))).toBe(true)
    expect(await staging()).toEqual([])
  })

  it('a file over the limit without a Content-Length is cut off while streaming and refused in a sentence; the others land', async () => {
    const upload = drive(async (_a, _f, f) => {
      await f.staged.commit()
      return { type: 'file', id: 'ok', name: f.name, outcome: 'created' }
    }, 1000)
    const form = new FormData()
    form.append('onConflict', 'fail')
    form.append('file', new File([new Uint8Array(5000)], 'huge.stl'))
    form.append('file', new File([new Uint8Array(1000)], 'fits.stl'))
    // Streamed without a length, as a chunked body is.
    const encoded = new Request('http://x', { method: 'POST', body: form })
    const res = await rawPost(encoded.body!, { 'content-type': encoded.headers.get('content-type')! })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      uploaded: [{ type: 'file', id: 'ok', name: 'fits.stl', outcome: 'created' }],
      errors: ['“huge.stl” is more than 1000 B; files can be at most 1000 B in one request.'],
      conflicts: [],
    })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(await staging()).toEqual([])
  })

  it('memory stays flat for a 50 MB file: what was read from the request but is not on disk yet stays a few chunks', async () => {
    let committed = 0
    drive(async (_a, _f, f) => {
      committed = f.staged.size
      await f.staged.commit()
      return { type: 'file', id: 'big', name: f.name, outcome: 'created' }
    }, 100 * 1024 * 1024)
    const total = 50 * 1024 * 1024
    const boundary = 'eeboundary'
    const head = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="onConflict"\r\n\r\nfail\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="assembly.step"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    )
    const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`)
    const chunk = 256 * 1024
    let sent = 0
    let worst = 0
    let stage = 0
    const onDisk = () => {
      const parts = readdirSync(join(dir, 'staging'), { withFileTypes: true }).filter((d) => d.isFile())
      return parts.length ? statSync(join(dir, 'staging', parts[0]!.name)).size : 0
    }
    // Each chunk is made when the route asks for it, never all at once (the client's side of a real upload).
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (stage === 0) {
            stage = 1
            return c.enqueue(head)
          }
          if (sent < total) {
            try {
              worst = Math.max(worst, sent - onDisk())
            } catch {
              worst = Math.max(worst, sent)
            }
            const n = Math.min(chunk, total - sent)
            sent += n
            return c.enqueue(new Uint8Array(n).fill(sent % 251))
          }
          c.enqueue(tail)
          c.close()
        },
      },
      { highWaterMark: 0 },
    )
    const res = await rawPost(body, { 'content-type': `multipart/form-data; boundary=${boundary}` })
    expect(res.status).toBe(200)
    expect(committed).toBe(total)
    // The old route held the whole body (formData) plus two copies of the file: ~150 MB here.
    expect(worst).toBeLessThan(4 * 1024 * 1024)
    expect(await staging()).toEqual([])
  })

  it('a body that stops sending is aborted (408, the plain sentence) and what it staged is thrown away (incident 2026-12-03)', async () => {
    const upload = drive(async () => ({}))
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
    expect(await staging()).toEqual([])
    // Its slot came back.
    expect((holder.slots as UploadSlots).inUse()).toBe(0)
  })

  it('a body that is not a multipart form is refused as before', async () => {
    drive(async () => ({}), 1000)
    const res = await rawPost('{}', { 'content-type': 'application/json' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'invalid', error: 'Send the files as a multipart form.' })
  })

  it('a broken multipart body is refused, and what it staged is thrown away', async () => {
    drive(async () => ({}))
    const res = await rawPost('--x\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n\r\nno closing boundary', {
      'content-type': 'multipart/form-data; boundary=x',
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'invalid', error: 'Send the files as a multipart form.' })
    expect(await staging()).toEqual([])
  })
})

describe('POST /api/drive/upload: at most N bodies at once per process (incident 2026-12-03, step 7)', () => {
  it('above the cap answers 429 with Retry-After and a plain sentence, without reading the body; a freed slot takes the next', async () => {
    holder.slots = createUploadSlots(1)
    drive(async (_a, _f, f) => {
      await f.staged.commit()
      return { type: 'file', id: 'x', name: f.name, outcome: 'created' }
    })
    // The first upload is still sending.
    const enc = new TextEncoder()
    let finish!: () => void
    const first = rawPost(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(enc.encode('--x\r\nContent-Disposition: form-data; name="onConflict"\r\n\r\nfail\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n\r\nslow'))
          finish = () => {
            c.enqueue(enc.encode('\r\n--x--\r\n'))
            c.close()
          }
        },
      }),
      { 'content-type': 'multipart/form-data; boundary=x' },
    )
    await vi.waitFor(() => expect((holder.slots as UploadSlots).inUse()).toBe(1))
    let read = false
    const busy = await rawPost(new ReadableStream<Uint8Array>({ pull() { read = true } }, { highWaterMark: 0 }), {
      'content-type': 'multipart/form-data; boundary=x',
    })
    expect(busy.status).toBe(429)
    expect(busy.headers.get('retry-after')).toBe('3')
    expect(await busy.json()).toEqual({
      error: 'Drive is taking in as many uploads as it can right now; send this file again in a few seconds.',
      code: 'busy',
    })
    expect(read).toBe(false)
    finish()
    expect((await first).status).toBe(200)
    expect((holder.slots as UploadSlots).inUse()).toBe(0)
    expect((await post([['onConflict', 'fail'], ['file', file('b.txt')]])).status).toBe(200)
  })

  it('a refused upload (413, 400) gives its slot back too', async () => {
    holder.slots = createUploadSlots(1)
    drive(async () => ({}), 1000)
    await rawPost('{}', { 'content-type': 'application/json' })
    await rawPost(new ReadableStream(), { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(1 << 20) })
    expect((holder.slots as UploadSlots).inUse()).toBe(0)
  })
})
