import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { memoryEditLockStore } from './locks'
import { memoryDriveAccess } from './memory-access'
import { createDriveService, DriveError, type Actor } from './service'
import { diskBlobStore } from '$lib/server/drive-files/storage'
import { memoryDriveStore } from './store'

// Contribute d046cd3f: revisions switchable on or off per file, and the diff between them visible.
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const alice: Actor = { kind: 'user', userId: 'alice' }
const bob: Actor = { kind: 'user', userId: 'bob' }

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-rev-'))
  dirs.push(dir)
  let t = Date.parse('2026-12-01T10:00:00Z')
  const drive = createDriveService({
    store: memoryDriveStore(),
    blobs: diskBlobStore(dir, Buffer.alloc(32, 7)),
    access: memoryDriveAccess({ users: { alice: { role: 'member' }, bob: { role: 'member' } }, groups: {} }),
    maxUploadBytes: 1024,
    locks: memoryEditLockStore(),
    now: () => new Date((t += 1000)),
  })
  return { drive }
}

async function expectCode(p: Promise<unknown>, code: DriveError['code']) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(DriveError)
  expect((err as DriveError).code).toBe(code)
}

describe('drive: keeping revisions on or off', () => {
  it('is on by default; switched off, saves replace the newest revision; switched on again, they add revisions', async () => {
    const { drive } = await setup()
    const doc = await drive.createDocument(alice, null, 'md', 'notes')
    await drive.writeText(alice, doc.id, 'one')
    await drive.writeText(alice, doc.id, 'two')
    expect(await drive.keepsRevisions(alice, doc.id)).toBe(true)
    expect(await drive.listRevisions(alice, doc.id)).toHaveLength(2)

    await drive.setKeepRevisions(alice, doc.id, false)
    expect(await drive.keepsRevisions(alice, doc.id)).toBe(false)
    await drive.writeText(alice, doc.id, 'three')
    await drive.writeText(alice, doc.id, 'four')
    const off = await drive.listRevisions(alice, doc.id)
    // The history from before stays; the newest revision carries the current text.
    expect(off).toHaveLength(2)
    expect((await drive.readRevision(alice, doc.id, off[0]!.id)).content).toBe('four')
    expect((await drive.readRevision(alice, doc.id, off[1]!.id)).content).toBe('one')

    await drive.setKeepRevisions(alice, doc.id, true)
    await drive.writeText(alice, doc.id, 'five')
    expect(await drive.listRevisions(alice, doc.id)).toHaveLength(3)
  })

  it('only someone who may edit the file switches it', async () => {
    const { drive } = await setup()
    const doc = await drive.createDocument(alice, null, 'md', 'notes')
    await expectCode(drive.setKeepRevisions(bob, doc.id, false), 'not_found')
  })
})

describe('drive: the diff between revisions', () => {
  it('shows what changed from one revision to another, or to the current text', async () => {
    const { drive } = await setup()
    const doc = await drive.createDocument(alice, null, 'md', 'notes')
    const v1 = await drive.writeText(alice, doc.id, 'a\nb\nc')
    const v2 = await drive.writeText(alice, doc.id, 'a\nB\nc')
    await drive.writeText(alice, doc.id, 'a\nB\nc\nd')
    const d = await drive.diffRevisions(alice, doc.id, v1.revision.id, v2.revision.id)
    expect(d).toMatchObject({ from: { id: v1.revision.id }, to: { id: v2.revision.id }, added: 1, removed: 1 })
    const toNow = await drive.diffRevisions(alice, doc.id, v1.revision.id, null)
    expect(toNow).toMatchObject({ to: null, added: 2, removed: 1 })
  })

  it('refuses a revision of another file', async () => {
    const { drive } = await setup()
    const a = await drive.createDocument(alice, null, 'md', 'a')
    const b = await drive.createDocument(alice, null, 'md', 'b')
    const va = await drive.writeText(alice, a.id, 'x')
    await expectCode(drive.diffRevisions(alice, b.id, va.revision.id, null), 'not_found')
  })
})
