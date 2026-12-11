// Moved from modules/drive (drive on the SDK): Drive over the core's REAL access contract, which
// the module reaches only through ctx.access / ctx.accessResources.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAccess } from '$lib/server/access'
import { memoryAccessStore } from '$lib/server/access/memory-store'
import { contractDriveAccess } from '../../../../modules/drive/access-port'
import { memoryEditLockStore } from '../../../../modules/drive/locks'
import { createDriveService, type Actor } from '../../../../modules/drive/service'
import { createDriveSourceWriter } from '../../../../modules/drive/source-writer'
import { diskBlobStore } from '../../../../contracts/sdk/official/test-kernel'
import { memoryDriveStore } from '../../../../modules/drive/store'

/** Drive through the REAL access contract (createAccess + its memory store): chain inheritance, groups, audit, resolvers. */

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const u = (userId: string): Actor => ({ kind: 'user', userId })

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-contract-'))
  dirs.push(dir)
  const driveStore = memoryDriveStore()
  const store = memoryAccessStore({ users: { o: 'owner', a: 'member', b: 'member', c: 'member' }, groups: { design: ['c'] }, grants: [] })
  const audit = vi.fn(async () => {})
  const resolvers = {
    folder: async (id: string) => (await driveStore.getFolder(id)) !== null,
    file: async (id: string) => (await driveStore.getFile(id)) !== null,
  }
  const access = createAccess({ store, audit, resolvers })
  const port = contractDriveAccess({ access, store, audit, shareTargets: async () => ({ people: [], groups: [] }) })
  const blobs = diskBlobStore(dir, Buffer.alloc(32, 7))
  const drive = createDriveService({ store: driveStore, blobs, access: port, maxUploadBytes: 1 << 20, locks: memoryEditLockStore() })
  const writer = createDriveSourceWriter({ store: driveStore, blobs, access: port })
  return { drive, audit, store, writer }
}

describe('drive over the real access contract', () => {
  it('a member creating a folder becomes its manager through the contract (initializeGrants)', async () => {
    const { drive, store } = await setup()
    const f = await drive.createFolder(u('a'), null, 'Mine')
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: f.id }])).toEqual([
      { resourceType: 'folder', resourceId: f.id, subject: { kind: 'user', userId: 'a' }, level: 'manage' },
    ])
  })

  it('the creator shares a folder (audited as them); view inherits through the chain, edit lets a group rename', async () => {
    const { drive, audit } = await setup()
    const f = await drive.createFolder(u('a'), null, 'Projects')
    const sub = await drive.createFolder(u('a'), f.id, 'Deep')
    const doc = await drive.createDocument(u('a'), sub.id, 'md', 'notes')
    await expect(drive.readText(u('b'), doc.id)).rejects.toMatchObject({ code: 'not_found' })

    await drive.setGrants(u('a'), 'folder', f.id, [
      { subject: { kind: 'user', userId: 'a' }, level: 'manage' },
      { subject: { kind: 'user', userId: 'b' }, level: 'view' },
      { subject: { kind: 'group', groupId: 'design' }, level: 'edit' },
    ])
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ type: 'access.grants_set', principalId: 'a' }))
    expect((await drive.readText(u('b'), doc.id)).content).toBe('')
    await expect(drive.rename(u('b'), 'file', doc.id, 'x.md')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await drive.rename(u('c'), 'file', doc.id, 'by-c.md')).toMatchObject({ name: 'by-c.md' })
    expect((await drive.sharedWithMe(u('b'))).map((i) => i.name)).toEqual(['Projects'])
    expect(await drive.fileInfo(u('o'), doc.id)).toMatchObject({ canManage: true })
  })

  it('a member without manage cannot share; unknown members are refused plainly; delete forever drops the grants', async () => {
    const { drive, store } = await setup()
    const f = await drive.createFolder(u('a'), null, 'P')
    await drive.setGrants(u('a'), 'folder', f.id, [
      { subject: { kind: 'user', userId: 'a' }, level: 'manage' },
      { subject: { kind: 'user', userId: 'b' }, level: 'edit' },
    ])
    await expect(drive.setGrants(u('b'), 'folder', f.id, [])).rejects.toMatchObject({ code: 'forbidden' })
    await expect(drive.setGrants(u('a'), 'folder', f.id, [{ subject: { kind: 'user', userId: 'a' }, level: 'manage' }, { subject: { kind: 'user', userId: 'ghost' }, level: 'view' }])).rejects.toMatchObject({
      code: 'invalid',
    })
    await drive.moveToTrash(u('a'), 'folder', f.id)
    await drive.deleteForever(u('a'), 'folder', f.id)
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: f.id }])).toEqual([])
  })
  it('a source root gets its company view grant from the system (audited as the source); members view, nobody edits', async () => {
    const { drive, audit, store, writer } = await setup()
    const root = await writer.ensureRoot('repos', 'GitHub')
    const page = await writer.upsertText('repos', 'p', null, 'Overview.md', '# hi')
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: root.folderId }])).toEqual([
      { resourceType: 'folder', resourceId: root.folderId, subject: { kind: 'company' }, level: 'view' },
    ])
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: 'repos',
      payload: { resourceType: 'folder', resourceId: root.folderId, before: [], after: [{ subject: 'company', level: 'view' }] },
    })
    expect((await drive.readText(u('b'), page.fileId)).content).toBe('# hi')
    await expect(drive.writeText(u('o'), page.fileId, 'x')).rejects.toMatchObject({ code: 'forbidden' })
    // The owner can still narrow it with normal sharing.
    await drive.setGrants(u('o'), 'folder', root.folderId, [])
    await expect(drive.readText(u('b'), page.fileId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('removing a source prefix drops the grants of all doomed items in one lookup, audited as the source', async () => {
    const { drive, audit, store, writer } = await setup()
    await writer.ensureRoot('repos', 'GitHub')
    const repo = await writer.upsertFolder('repos', 'repo:1', null, 'acme')
    const docs = await writer.upsertFolder('repos', 'repo:1/docs', 'repo:1', 'docs')
    const page = await writer.upsertText('repos', 'repo:1/docs/a.md', 'repo:1/docs', 'a.md', 'a')
    await drive.setGrants(u('o'), 'folder', docs, [{ subject: { kind: 'user', userId: 'b' }, level: 'view' }])
    await drive.setGrants(u('o'), 'file', page.fileId, [{ subject: { kind: 'group', groupId: 'design' }, level: 'view' }])
    audit.mockClear()
    const grantsOn = vi.spyOn(store, 'grantsOn')

    expect(await writer.remove('repos', 'repo:1')).toBe(3)
    expect(grantsOn).toHaveBeenCalledTimes(1)
    for (const [type, id] of [['folder', repo], ['folder', docs], ['file', page.fileId]] as const)
      expect(await store.grantsOn([{ resourceType: type, resourceId: id }])).toEqual([])
    expect(audit).toHaveBeenCalledTimes(2)
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: 'repos',
      payload: { resourceType: 'folder', resourceId: docs, before: [{ subject: 'user:b', level: 'view' }], after: [] },
    })
  })
})
