import { mkdtemp, readdir, rm, utimes, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { diskBlobStore } from 'eigen-sdk/official/test-kernel'
import { type StagingBlobStore } from 'eigen-sdk/official'
import { sha256Hex } from 'eigen-sdk/official/blob-hash'
import { createUploadSessions, sweepStaleStaging, UploadSessionError, STALE_STAGING_MS } from './upload-sessions'

let dir = ''
let blobs: StagingBlobStore
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'drive-upload-sessions-'))
  blobs = diskBlobStore(dir, Buffer.alloc(32, 7))
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(dir, { recursive: true, force: true })
})

const staging = () => readdir(join(dir, 'staging')).catch(() => [] as string[])
async function* body(...parts: Uint8Array[]) {
  for (const p of parts) yield p
}
const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill)
const sessions = (maxFileBytes = 1 << 20, idleMs = 60_000) =>
  createUploadSessions({ stage: (s) => blobs.stage(s), maxFileBytes, idleMs })

describe('upload sessions: a big file in parts, appended to one staged file (wish 39774b9d)', () => {
  it('appends parts in order and finishes with the whole file staged under its sha256', async () => {
    const s = sessions()
    const a = bytes(1000, 1)
    const b = bytes(500, 2)
    const { id } = s.open('alice', { folderId: 'f1', name: 'video.mp4', size: 1500, mime: 'video/mp4' })
    expect(await s.append('alice', id, 0, body(a))).toEqual({ received: 1000 })
    expect(await s.append('alice', id, 1000, body(b.subarray(0, 200), b.subarray(200)))).toEqual({ received: 1500 })
    const done = await s.finish('alice', id)
    expect(done.meta).toEqual({ folderId: 'f1', name: 'video.mp4', size: 1500, mime: 'video/mp4' })
    const whole = new Uint8Array([...a, ...b])
    expect(done.staged.sha256).toBe(sha256Hex(whole))
    expect(done.staged.size).toBe(1500)
    await done.staged.commit()
    expect(Buffer.from(await blobs.get(sha256Hex(whole))).equals(Buffer.from(whole))).toBe(true)
    s.close('alice', id)
    expect(await staging()).toEqual([])
  })

  it('a part sent at the wrong offset is refused with what the server has, so the client resumes there', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 300, mime: null })
    await s.append('alice', id, 0, body(bytes(100)))
    const err = await s.append('alice', id, 50, body(bytes(100))).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadSessionError)
    expect(err).toMatchObject({ code: 'offset', received: 100 })
  })

  it('a part that breaks off keeps what arrived: the client resumes from the received count', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'cad.step', size: 300, mime: null })
    async function* broken() {
      yield bytes(120, 3)
      throw new Error('connection reset')
    }
    await expect(s.append('alice', id, 0, broken())).rejects.toThrow('connection reset')
    expect(s.received('alice', id)).toBe(120)
    await s.append('alice', id, 120, body(bytes(180, 3)))
    const done = await s.finish('alice', id)
    expect(done.staged.sha256).toBe(sha256Hex(bytes(300, 3)))
    await done.staged.discard()
  })

  it('refuses a file over the maximum when it opens, in a sentence with both sizes', () => {
    const s = sessions(1000)
    expect(() => s.open('alice', { folderId: null, name: 'huge.mov', size: 5000, mime: null })).toThrow(
      '“huge.mov” is 4.9 KB; files can be at most 1000 B.',
    )
  })

  it('refuses more bytes than announced, and the staged file goes', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 100, mime: null })
    await expect(s.append('alice', id, 0, body(bytes(150)))).rejects.toMatchObject({ code: 'too_large' })
    await vi.waitFor(async () => expect(await staging()).toEqual([]))
    expect(() => s.received('alice', id)).toThrow(UploadSessionError)
  })

  it('finishing before every byte arrived is refused with how far it got', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 100, mime: null })
    await s.append('alice', id, 0, body(bytes(40)))
    await expect(s.finish('alice', id)).rejects.toMatchObject({ code: 'incomplete', received: 40 })
  })

  it('another person cannot see or touch the session', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 10, mime: null })
    await expect(s.append('bob', id, 0, body(bytes(10)))).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a finished session keeps its staged file until closed (a clash answered later commits it without sending it again)', async () => {
    const s = sessions()
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 10, mime: null })
    await s.append('alice', id, 0, body(bytes(10)))
    const first = await s.finish('alice', id)
    await first.staged.discard() // what the service does after a refused upload: a no-op for the session's file
    expect(await staging()).toHaveLength(1)
    const again = await s.finish('alice', id)
    expect(again.staged.sha256).toBe(first.staged.sha256)
    s.close('alice', id)
    await vi.waitFor(async () => expect(await staging()).toEqual([]))
  })

  it('a session idle past its time is dropped with its staged bytes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const s = sessions(1 << 20, 1000)
    const { id } = s.open('alice', { folderId: null, name: 'a.bin', size: 100, mime: null })
    await s.append('alice', id, 0, body(bytes(10)))
    vi.advanceTimersByTime(1001)
    vi.useRealTimers()
    await vi.waitFor(async () => expect(await staging()).toEqual([]))
    expect(() => s.received('alice', id)).toThrow('This upload is no longer on the server')
  })
})

describe('sweepStaleStaging: .part files a dead process left behind (round 4 open point)', () => {
  it('removes .part files older than the cut-off and keeps fresh ones', async () => {
    await mkdir(join(dir, 'staging'), { recursive: true })
    const old = join(dir, 'staging', 'old.part')
    const fresh = join(dir, 'staging', 'fresh.part')
    await writeFile(old, 'x')
    await writeFile(fresh, 'y')
    const now = new Date()
    const past = new Date(now.getTime() - STALE_STAGING_MS - 1000)
    await utimes(old, past, past)
    expect(await sweepStaleStaging(dir, now)).toEqual({ removed: 1 })
    expect(await staging()).toEqual(['fresh.part'])
  })

  it('a store without a staging folder has nothing to sweep', async () => {
    expect(await sweepStaleStaging(dir, new Date())).toEqual({ removed: 0 })
  })
})
