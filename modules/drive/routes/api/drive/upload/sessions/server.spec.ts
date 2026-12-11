import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { diskBlobStore } from 'eigen-sdk/official/test-kernel'
import { type StagedBlob, type StagingBlobStore } from 'eigen-sdk/official'
import { sha256Hex } from 'eigen-sdk/official/blob-hash'
import { UploadConflictError } from '../../../../../seam'
import { createUploadSessions, type UploadSessions } from '../../../../../upload-sessions'
import { createUploadSlots, type UploadSlots } from '../../../../../upload-stream'
// Error reports and refusals are the page host's (seam.ts): the test kernel's stand-ins.
bindTestPageHost()
bindTestPageActions()

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown, slots: null as unknown, sessions: null as unknown } }))
vi.mock('../../../../../seam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../seam')>()
  return {
    ...actual,
    driveService: async () => holder.drive,
    uploadSlots: () => holder.slots as UploadSlots,
    liveUploadSessions: async () => holder.sessions as UploadSessions,
    REQUEST_BODY_IDLE_TIMEOUT_MS: 50,
  }
})

const open = await import('./+server')
const part = await import('./[id]/+server')
const finish = await import('./[id]/finish/+server')

let dir = ''
let blobs: StagingBlobStore
type Staged = { name: string; staged: StagedBlob; mime: string | null }
let upload: ReturnType<typeof vi.fn<(a: unknown, folder: string | null, f: Staged, on: string) => Promise<unknown>>>
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'drive-upload-sessions-route-'))
  blobs = diskBlobStore(dir, Buffer.alloc(32, 7))
  holder.slots = createUploadSlots(4)
  holder.sessions = createUploadSessions({ stage: (s) => blobs.stage(s), maxFileBytes: 10_000 })
  upload = vi.fn(async (_a, _folder, f: Staged) => {
    await f.staged.commit()
    return { type: 'file', id: 'v1', name: f.name, outcome: 'created' }
  })
  holder.drive = { upload: (...a: Parameters<typeof upload>) => upload(...a), maxUploadBytes: 10_000 }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})
const staging = () => readdir(join(dir, 'staging')).catch(() => [] as string[])

const ev = (method: string, path: string, init: { body?: BodyInit; headers?: Record<string, string> } = {}, params: Record<string, string> = {}, user = 'alice') => ({
  locals: { user: { id: user } },
  params,
  url: new URL(`http://localhost${path}`),
  request: new Request(`http://localhost${path}`, { method, body: init.body, headers: init.headers, duplex: 'half' } as RequestInit),
})
const jsonEv = (method: string, path: string, body: unknown, params: Record<string, string> = {}, user = 'alice') =>
  ev(method, path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, params, user)

async function start(size: number, name = 'film.mp4') {
  const res = await open.POST(jsonEv('POST', '/api/drive/upload/sessions', { folderId: 'f1', name, size, mime: 'video/mp4' }) as never)
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; partBytes: number }
}
const put = (id: string, offset: number, bytes: Uint8Array, user = 'alice') =>
  part.PUT(ev('PUT', `/api/drive/upload/sessions/${id}?offset=${offset}`, { body: bytes, headers: { 'content-type': 'application/octet-stream' } }, { id }, user) as never)
const done = (id: string, onConflict: string) =>
  finish.POST(jsonEv('POST', `/api/drive/upload/sessions/${id}/finish`, { onConflict }, { id }) as never)

describe('/api/drive/upload/sessions: a big file in parts (wish 39774b9d)', () => {
  it('open → parts → finish lands the whole file in Drive, with its folder, name and type', async () => {
    const { id, partBytes } = await start(3000)
    expect(partBytes).toBeGreaterThan(0)
    const whole = new Uint8Array(3000).map((_, i) => i % 251)
    expect(await (await put(id, 0, whole.subarray(0, 2000))).json()).toEqual({ received: 2000 })
    expect(await (await put(id, 2000, whole.subarray(2000))).json()).toEqual({ received: 3000 })
    const res = await done(id, 'fail')
    expect(await res.json()).toEqual({ uploaded: [{ type: 'file', id: 'v1', name: 'film.mp4', outcome: 'created' }], errors: [], conflicts: [] })
    expect(upload.mock.calls[0]![1]).toBe('f1')
    expect(upload.mock.calls[0]![2]).toMatchObject({ name: 'film.mp4', mime: 'video/mp4' })
    expect(Buffer.from(await blobs.get(sha256Hex(whole))).equals(Buffer.from(whole))).toBe(true)
    expect(await staging()).toEqual([])
    // The session is gone once the file landed.
    expect((await put(id, 3000, new Uint8Array(1))).status).toBe(404)
  })

  it('refuses a file over Drive’s maximum when it opens: 413 and the sentence with both sizes', async () => {
    const res = await open.POST(jsonEv('POST', '/api/drive/upload/sessions', { folderId: null, name: 'big.mov', size: 20_000, mime: null }) as never)
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ code: 'too_large', error: '“big.mov” is 20 KB; files can be at most 9.8 KB.' })
  })

  it('a part at the wrong offset: 409 with what the server has', async () => {
    const { id } = await start(100)
    await put(id, 0, new Uint8Array(40))
    const res = await put(id, 10, new Uint8Array(40))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'offset', received: 40 })
  })

  it('a part over the largest part size is refused by its Content-Length before reading', async () => {
    const { id } = await start(100)
    const res = await part.PUT(
      ev('PUT', `/api/drive/upload/sessions/${id}?offset=0`, { body: new Uint8Array(10), headers: { 'content-length': String(65 * 1024 * 1024) } }, { id }) as never,
    )
    expect(res.status).toBe(413)
    expect((await res.json()).error).toMatch(/A part can be at most 64 MB/)
  })

  it('every upload slot taken: 429 with Retry-After, before the part is read', async () => {
    const { id } = await start(100)
    holder.slots = createUploadSlots(1)
    ;(holder.slots as UploadSlots).take()
    const res = await put(id, 0, new Uint8Array(10))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('3')
  })

  it('a clash keeps the staged file: answered with replace, finish lands it without sending the file again', async () => {
    const existing = { type: 'file', id: 'old', name: 'film.mp4' }
    upload.mockImplementationOnce(async () => {
      throw new UploadConflictError('“film.mp4” already exists in Videos.', existing as never)
    })
    const { id } = await start(10)
    await put(id, 0, new Uint8Array(10).fill(9))
    expect(await (await done(id, 'fail')).json()).toEqual({ uploaded: [], errors: [], conflicts: [{ name: 'film.mp4', error: '“film.mp4” already exists in Videos.', existing }] })
    expect(await staging()).toHaveLength(1)
    expect(await (await done(id, 'replace')).json()).toMatchObject({ uploaded: [{ id: 'v1' }] })
    expect(upload.mock.calls[1]![3]).toBe('replace')
    expect(await staging()).toEqual([])
  })

  it('another person’s session is not found', async () => {
    const { id } = await start(10)
    expect((await put(id, 0, new Uint8Array(10), 'bob')).status).toBe(404)
  })

  it('DELETE cancels: the staged bytes go', async () => {
    const { id } = await start(100)
    await put(id, 0, new Uint8Array(10))
    expect((await part.DELETE(ev('DELETE', `/api/drive/upload/sessions/${id}`, {}, { id }) as never)).status).toBe(200)
    await vi.waitFor(async () => expect(await staging()).toEqual([]))
  })

  it('GET says how many bytes the server has (where to resume)', async () => {
    const { id } = await start(100)
    await put(id, 0, new Uint8Array(25))
    expect(await (await part.GET(ev('GET', `/api/drive/upload/sessions/${id}`, {}, { id }) as never)).json()).toEqual({ received: 25 })
  })
})
