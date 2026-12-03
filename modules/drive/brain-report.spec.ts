import { describe, expect, it } from 'vitest'
import { memoryIntake } from '$lib/server/brain/intake/test-intake'
import { parseBrainItemReport } from '$lib/server/brain/intake/types'
import type { Grant } from './access-port'
import { driveManifest } from './manifest'
import { DRIVE_BRAIN_KINDS, driveBrainReadable, driveFileAudience, reconcileDriveBrain, type DriveBrainDeps } from './brain-report'
import type { DriveFile, DriveFolder } from './store'

const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, n))
const folder = (id: string, over: Partial<DriveFolder> = {}): DriveFolder => ({
  id, parentId: null, name: id, ownerId: 'anna', createdAt: at(0), updatedAt: at(0), trashedAt: null, archivedAt: null, archivedBy: null, source: null, ...over,
})
const file = (id: string, over: Partial<DriveFile> = {}): DriveFile => ({
  id, folderId: null, name: `${id}.md`, ownerId: 'anna', mime: 'text/markdown', size: 10, sha256: 's', createdAt: at(0), updatedAt: at(1),
  trashedAt: null, archivedAt: null, archivedBy: null, source: null, contentDate: null, contentDateKind: null, ...over,
})
const company = (resourceType: 'file' | 'folder', resourceId: string): Grant => ({ resourceType, resourceId, subject: { kind: 'company' }, level: 'view' })
const user = (resourceType: 'file' | 'folder', resourceId: string, userId: string): Grant => ({ resourceType, resourceId, subject: { kind: 'user', userId }, level: 'view' })

function world() {
  const state = { folders: [] as DriveFolder[], files: [] as DriveFile[], grants: [] as Grant[], groups: [] as Array<{ id: string; memberIds: string[] }>, texts: new Map<string, string>() }
  const intake = memoryIntake()
  const deps: DriveBrainDeps = {
    listAll: async () => ({ folders: state.folders, files: state.files }),
    grantsOn: async (rs) => state.grants.filter((g) => rs.some((r) => r.resourceType === g.resourceType && r.resourceId === g.resourceId)),
    groups: async () => state.groups,
    readText: async (id) => {
      const t = state.texts.get(id)
      if (t === undefined) throw new Error('cannot read')
      return t
    },
    reconcile: intake.reconcile,
    log: () => {},
  }
  return { state, intake, run: () => reconcileDriveBrain(deps), item: (id: string) => intake.items.get(`drive/file/${id}`) }
}

/** Drive → brain (plan/phase-brain-wiki.md W1): readable files with their real audience. */
describe('drive → brain reports', () => {
  it('the manifest declares the kinds it reports', () => {
    expect(driveManifest.brain).toEqual({ kinds: [...DRIVE_BRAIN_KINDS] })
  })

  it('reads text documents and office files, not HTML pages, images or huge files', () => {
    expect(driveBrainReadable({ name: 'a.md', mime: 'text/markdown', size: 1 })).toBe(true)
    expect(driveBrainReadable({ name: 'a.txt', mime: 'text/plain', size: 1 })).toBe(true)
    expect(driveBrainReadable({ name: 'a.pdf', mime: 'application/pdf', size: 1 })).toBe(true)
    expect(driveBrainReadable({ name: 'a.docx', mime: '', size: 1 })).toBe(true)
    expect(driveBrainReadable({ name: 'a.pptx', mime: '', size: 1 })).toBe(true)
    expect(driveBrainReadable({ name: 'a.html', mime: 'text/html', size: 1 })).toBe(false)
    expect(driveBrainReadable({ name: 'a.png', mime: 'image/png', size: 1 })).toBe(false)
    expect(driveBrainReadable({ name: 'a.pdf', mime: 'application/pdf', size: 26 * 1024 * 1024 })).toBe(false)
  })

  it('audience: company grant anywhere on the chain → company; people/groups → members with owner; none → owner', () => {
    const none = () => []
    const groups = (g: string) => (g === 'sales' ? ['carl', 'dora'] : [])
    expect(driveFileAudience({ id: 'f', ownerId: 'anna' }, [], none, groups)).toEqual({ kind: 'owner' })
    expect(driveFileAudience({ id: 'f', ownerId: 'anna' }, ['p', 'top'], (t, id) => (t === 'folder' && id === 'top' ? [company('folder', 'top')] : []), groups)).toEqual({ kind: 'company' })
    expect(
      driveFileAudience({ id: 'f', ownerId: 'anna' }, ['p'], (t, id) => (t === 'file' ? [user('file', id, 'ben')] : [{ resourceType: 'folder', resourceId: 'p', subject: { kind: 'group', groupId: 'sales' }, level: 'view' } as Grant]), groups),
    ).toEqual({ kind: 'members', userIds: ['anna', 'ben', 'carl', 'dora'] })
  })

  it('reports create, content change, sharing, narrowing (company → private), trash and restore', async () => {
    const w = world()
    w.state.folders.push(folder('shared'))
    w.state.files.push(file('plan', { folderId: 'shared' }), file('notes'))
    w.state.texts.set('plan', '# Plan\nShip W1.').set('notes', 'mine')
    w.state.grants.push(company('folder', 'shared'))

    await w.run()
    const plan = w.item('plan')!
    expect(parseBrainItemReport({ op: 'upsert', item: plan.item })).toBeTruthy()
    expect(plan.item).toMatchObject({ sourceModule: 'drive', sourceKind: 'file', sourceId: 'plan', version: at(1).getTime(), ownerUserId: 'anna', audience: { kind: 'company' }, title: 'plan.md', text: '# Plan\nShip W1.', ref: '/drive/file/plan' })
    expect(w.item('notes')!.item!.audience).toEqual({ kind: 'owner' })

    // Nothing changed → nothing sent.
    const before = w.intake.sent.length
    await w.run()
    expect(w.intake.sent.length).toBe(before)

    // A new revision (updated_at moves) → a higher version with the new text.
    w.state.files[0] = { ...w.state.files[0], updatedAt: at(5) }
    w.state.texts.set('plan', '# Plan\nShip W1b.')
    await w.run()
    expect(w.item('plan')!).toMatchObject({ version: at(5).getTime(), item: { text: '# Plan\nShip W1b.' } })

    // Narrowing: the folder's company grant goes → the wiki must stop seeing it (owner audience, next version).
    w.state.grants = []
    await w.run()
    expect(w.item('plan')!).toMatchObject({ version: at(5).getTime() + 1, item: { audience: { kind: 'owner' } } })

    // Shared with one person → members.
    w.state.grants.push(user('file', 'notes', 'ben'))
    await w.run()
    expect(w.item('notes')!.item!.audience).toEqual({ kind: 'members', userIds: ['anna', 'ben'] })

    // Trash (the file, or a folder above it) → delete; restore → revived above the tombstone.
    w.state.folders[0] = { ...w.state.folders[0], trashedAt: at(9) }
    await w.run()
    expect(w.item('plan')).toMatchObject({ deleted: true, version: at(5).getTime() + 2 })
    w.state.folders[0] = { ...w.state.folders[0], trashedAt: null }
    await w.run()
    expect(w.item('plan')).toMatchObject({ deleted: false, version: at(5).getTime() + 3 })

    // Deleted forever → delete.
    w.state.files = w.state.files.filter((f) => f.id !== 'notes')
    await w.run()
    expect(w.item('notes')!.deleted).toBe(true)
  })

  it('leaves out source copies, HTML and files whose text cannot be read (and does not retry them each tick)', async () => {
    const w = world()
    w.state.folders.push(folder('gh', { source: 'github' }))
    w.state.files.push(file('code', { folderId: 'gh', source: 'github' }), file('page', { name: 'page.html', mime: 'text/html' }), file('broken', { name: 'scan.pdf', mime: 'application/pdf' }))
    w.state.texts.set('code', 'x').set('page', '<p>x</p>')
    const r = await w.run()
    expect(r).toEqual({ upserts: 0, deletes: 0, unreadable: 1 })
    expect(w.intake.items.size).toBe(0)
    // Reading the broken one again on the next tick is skipped.
    let reads = 0
    w.state.texts = new Map()
    const again = await reconcileDriveBrain({
      listAll: async () => ({ folders: w.state.folders, files: w.state.files }),
      grantsOn: async () => [],
      groups: async () => [],
      readText: async () => {
        reads++
        throw new Error('cannot read')
      },
      reconcile: w.intake.reconcile,
      log: () => {},
    })
    expect(again.unreadable).toBe(1)
    expect(reads).toBe(0)
  })
})
