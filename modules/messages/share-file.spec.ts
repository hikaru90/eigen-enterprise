import { describe, expect, it } from 'vitest'
import { createChannel, listMessages, MessagesError, openDm, shareFile } from './service'
import { depthFixture } from './test-fixtures'

/** Wish 80e2808a: share a Drive file as a link in a chat, respecting Drive access. */

/** A file in Bea's own (ungranted) Drive folder: only Bea (and owner/admin) may open it. */
async function beasFile(f: ReturnType<typeof depthFixture>) {
  const folder = await f.drive.createSystemFolder(null, 'Bea private')
  await f.drive.initFolderGrants('bea', folder, [{ subject: { kind: 'user', userId: 'bea' }, level: 'manage' }])
  const up = await f.drive.upload('bea', folder, { name: 'Plan.pdf', mime: 'application/pdf', bytes: new Uint8Array(5) })
  if (!up.ok) throw new Error(up.error)
  return up.file
}

describe('messages: share a Drive file in a chat', () => {
  it('posts a message whose link card is the file, when everyone in the chat can open it', async () => {
    const f = depthFixture()
    const file = await beasFile(f)
    const dm = await openDm(f.deps, 'bea', ['owner'])
    const out = await shareFile(f.deps, 'bea', dm.id, file.id, { text: 'Have a look' })
    expect(out.posted).toBe(true)
    if (!out.posted) return
    expect(out.message.body).toBe('Have a look')
    expect(out.message.attachments.map((a) => [a.fileId, a.name])).toEqual([[file.id, 'Plan.pdf']])
    expect(out.sharedWith).toEqual([])
    const seen = (await listMessages(f.deps, 'owner', dm.id)).messages.at(-1)!
    expect(seen.attachments[0]!.fileId).toBe(file.id)
  })

  it('stops and names who cannot open the file, posting nothing, when share_with_missing is not decided', async () => {
    const f = depthFixture()
    const file = await beasFile(f)
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const out = await shareFile(f.deps, 'bea', dm.id, file.id, {})
    expect(out).toEqual({ posted: false, file: { id: file.id, name: 'Plan.pdf' }, missing: [{ id: 'carl', name: 'Carl Member' }] })
    expect((await listMessages(f.deps, 'bea', dm.id)).messages).toHaveLength(0)
  })

  it('shares the file (view) with the people missing access, then posts', async () => {
    const f = depthFixture()
    const file = await beasFile(f)
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const out = await shareFile(f.deps, 'bea', dm.id, file.id, { shareWithMissing: true })
    expect(out.posted).toBe(true)
    if (!out.posted) return
    expect(out.sharedWith).toEqual(['carl'])
    expect(await f.drive.fileInfo('carl', file.id)).not.toBeNull()
    expect(f.drive.fileGrants.get(file.id)).toEqual([{ subject: { kind: 'user', userId: 'carl' }, level: 'view' }])
  })

  it('posts without sharing when share_with_missing is false (the link stays closed to them)', async () => {
    const f = depthFixture()
    const file = await beasFile(f)
    const ch = await createChannel(f.deps, 'bea', { name: 'ops', private: true, userIds: ['carl'] })
    const out = await shareFile(f.deps, 'bea', ch.id, file.id, { shareWithMissing: false })
    expect(out.posted).toBe(true)
    expect(await f.drive.fileInfo('carl', file.id)).toBeNull()
  })

  it('refuses a file the person cannot open, and sharing on a file they may only view', async () => {
    const f = depthFixture()
    const file = await beasFile(f)
    const dm = await openDm(f.deps, 'carl', ['bea'])
    await expect(shareFile(f.deps, 'carl', dm.id, file.id, {})).rejects.toMatchObject({ code: 'not_found' })
    f.drive.fileGrants.set(file.id, [{ subject: { kind: 'user', userId: 'carl' }, level: 'view' }])
    f.directory.people.push({ id: 'dan', name: 'Dan Member', email: 'dan@co.test', kind: 'human' })
    f.directory.roles.set('dan', 'member')
    f.access.roles.set('dan', 'member')
    const withDan = await openDm(f.deps, 'carl', ['dan'])
    const err = await shareFile(f.deps, 'carl', withDan.id, file.id, { shareWithMissing: true }).catch((e) => e)
    expect(err).toBeInstanceOf(MessagesError)
    expect(err).toMatchObject({ code: 'forbidden' })
    expect((await listMessages(f.deps, 'carl', withDan.id)).messages).toHaveLength(0)
  })
})
