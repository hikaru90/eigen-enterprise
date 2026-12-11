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
import { BRAIN_SYSTEM_READER, createDriveService, MESSAGES_SYSTEM_OWNER, type Actor } from '../../../../modules/drive/service'
import { diskBlobStore } from '../../../../contracts/sdk/official/test-kernel'
import { memoryDriveStore } from '../../../../modules/drive/store'

/**
 * Owner, 2026-12-09: admins (and the owner) see all of Drive, except DM attachments, which are
 * the DM's participants' alone. Through the REAL access contract: the DM's folder is marked
 * participant-only (Messages' folder row for a `dm` conversation), so the admin override stops there.
 */

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const u = (userId: string): Actor => ({ kind: 'user', userId })
const messages: Actor = { kind: 'agent', id: MESSAGES_SYSTEM_OWNER }
const text = (s: string) => new TextEncoder().encode(s)

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-dm-'))
  dirs.push(dir)
  const driveStore = memoryDriveStore()
  const store = memoryAccessStore({ users: { o: 'owner', adm: 'admin', bea: 'member', carl: 'member', m: 'member' }, grants: [] })
  const audit = vi.fn(async () => {})
  const resolvers = {
    folder: async (id: string) => (await driveStore.getFolder(id)) !== null,
    file: async (id: string) => (await driveStore.getFile(id)) !== null,
  }
  const access = createAccess({ store, audit, resolvers })
  const port = contractDriveAccess({ access, store, audit, shareTargets: async () => ({ people: [], groups: [] }) })
  const drive = createDriveService({ store: driveStore, blobs: diskBlobStore(dir, Buffer.alloc(32, 7)), access: port, maxUploadBytes: 1 << 20, locks: memoryEditLockStore() })

  // What Messages does on a DM's first attachment (messages/service.ts conversationFolder).
  const root = await drive.createFolder(messages, null, 'Messages')
  const dm = await drive.createFolder(messages, root.id, 'DM · Bea, Carl')
  await access.initializeGrants('bea', 'folder', dm.id, [
    { subject: { kind: 'user', userId: 'bea' }, level: 'edit' },
    { subject: { kind: 'user', userId: 'carl' }, level: 'edit' },
  ])
  store.participantOnly.add(dm.id)
  const file = await drive.upload(u('bea'), dm.id, { name: 'contract-draft.txt', bytes: text('just between us'), mime: 'text/plain' }, 'rename')

  // An ordinary Drive item a member keeps to themself.
  const mine = await drive.createFolder(u('m'), null, 'Mine')
  const memo = await drive.upload(u('m'), mine.id, { name: 'memo-draft.txt', bytes: text('memo'), mime: 'text/plain' }, 'rename')
  return { drive, access, dm, file, mine, memo }
}

describe('DM attachments are the participants’ alone (not the owner/admin override)', () => {
  it('participants list, find and read the attachment', async () => {
    const { drive, dm, file } = await setup()
    for (const who of ['bea', 'carl']) {
      expect((await drive.listFolder(u(who), dm.id)).items.map((i) => i.name)).toEqual(['contract-draft.txt'])
      expect((await drive.search(u(who), 'contract')).map((i) => i.id)).toEqual([file.id])
      expect(new TextDecoder().decode((await drive.readFile(u(who), file.id)).bytes)).toBe('just between us')
    }
    expect((await drive.messagesFolders(u('carl'))).map((f) => f.id)).toEqual([dm.id])
  })

  it('an admin and the owner cannot list, search, read, open the sharing of, or re-share it', async () => {
    const { drive, dm, file } = await setup()
    for (const who of ['adm', 'o']) {
      expect(await drive.messagesFolders(u(who))).toEqual([])
      await expect(drive.listFolder(u(who), dm.id)).rejects.toMatchObject({ code: 'not_found' })
      expect(await drive.search(u(who), 'contract')).toEqual([])
      await expect(drive.readFile(u(who), file.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(drive.fileInfo(u(who), file.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(drive.getGrants(u(who), 'folder', dm.id)).rejects.toBeTruthy()
      await expect(
        drive.setGrants(u(who), 'folder', dm.id, [{ subject: { kind: 'user', userId: who }, level: 'manage' }]),
      ).rejects.toBeTruthy()
    }
  })

  it('a member outside the DM and a non-member agent (AI tools) do not reach it; the brain reader does (participants as audience)', async () => {
    const { drive, file } = await setup()
    await expect(drive.readFile(u('m'), file.id)).rejects.toMatchObject({ code: 'not_found' })
    const agent: Actor = { kind: 'agent', id: 'agent:1' }
    await expect(drive.readFile(agent, file.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await drive.search(agent, 'contract')).toEqual([])
    const brain: Actor = { kind: 'agent', id: BRAIN_SYSTEM_READER }
    expect((await drive.readText(brain, file.id)).content).toBe('just between us')
  })

  it('ordinary Drive items stay visible to admins and the owner, and to agents', async () => {
    const { drive, access, mine, memo } = await setup()
    for (const who of ['adm', 'o']) {
      expect((await drive.listFolder(u(who), mine.id)).items.map((i) => i.name)).toEqual(['memo-draft.txt'])
      expect((await drive.search(u(who), 'memo')).map((i) => i.id)).toEqual([memo.id])
      expect(await drive.fileInfo(u(who), memo.id)).toMatchObject({ canManage: true })
    }
    expect((await drive.search({ kind: 'agent', id: 'agent:1' }, 'memo')).map((i) => i.id)).toEqual([memo.id])
    expect(await access.canAccess('adm', 'folder', mine.id, 'manage')).toBe(true)
  })
})
