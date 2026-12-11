// Moved from modules/drive (drive on the SDK): Drive over the core's REAL access contract, which
// the module reaches only through ctx.access / ctx.accessResources.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAccess } from '$lib/server/access'
import { memoryAccessStore } from '$lib/server/access/memory-store'
import type { Grant } from '$lib/server/access'
import { contractDriveAccess, type AccessLevel, type DriveAccessPort } from '../../../../modules/drive/access-port'
import { memoryEditLockStore } from '../../../../modules/drive/locks'
import { createDriveService, MESSAGES_SYSTEM_OWNER, type Actor, type ItemType, type ItemView } from '../../../../modules/drive/service'
import { diskBlobStore } from '../../../../contracts/sdk/official/test-kernel'
import { memoryDriveStore, type DriveFile, type DriveFolder, type DriveStore } from '../../../../modules/drive/store'

/**
 * Drive's listings decide visibility and rights for many items at once (one
 * folder-chain read, one grant read). These specs pin that the batched
 * answers are exactly what the per-item rules give (a reference copy of the
 * per-item algorithm below), and that a listing's reads don't grow with the
 * number of items.
 */

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const T0 = Date.parse('2026-01-01T00:00:00Z')
let tick = 0
const at = () => new Date(T0 + (tick += 60_000))

function folder(id: string, parentId: string | null, ownerId: string, over: Partial<DriveFolder> = {}): DriveFolder {
  const t = at()
  return { id, parentId, name: over.name ?? id, ownerId, createdAt: t, updatedAt: t, trashedAt: null, archivedAt: null, archivedBy: null, source: null, ...over }
}
function file(id: string, folderId: string | null, ownerId: string, over: Partial<DriveFile> = {}): DriveFile {
  const t = at()
  return {
    id,
    folderId,
    name: over.name ?? `${id}.txt`,
    ownerId,
    mime: 'text/plain',
    size: 1,
    sha256: 'a'.repeat(64),
    createdAt: t,
    updatedAt: t,
    trashedAt: null,
    archivedAt: null,
    archivedBy: null,
    source: null,
    contentDate: null,
    contentDateKind: null,
    ...over,
  }
}
const grant = (resourceType: 'folder' | 'file', resourceId: string, subject: Grant['subject'], level: AccessLevel): Grant => ({ resourceType, resourceId, subject, level })
const user = (userId: string) => ({ kind: 'user' as const, userId })

async function world() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-batch-'))
  dirs.push(dir)
  const store = memoryDriveStore()
  const accessStore = memoryAccessStore({
    users: { o: 'owner', ad: 'admin', a: 'member', b: 'member', c: 'member', d: 'member' },
    groups: { design: ['c', 'd'] },
  })
  const resolvers = {
    folder: async (id: string) => (await store.getFolder(id)) !== null,
    file: async (id: string) => (await store.getFile(id)) !== null,
  }
  const access = createAccess({ store: accessStore, audit: async () => {}, resolvers })
  access.registerResourceResolver('folder', resolvers.folder, async (ids) => new Set((await store.getFolders([...ids])).map((f) => f.id)))
  access.registerResourceResolver('file', resolvers.file, async (ids) => new Set((await store.getFiles([...ids])).map((f) => f.id)))
  const port = contractDriveAccess({
    access,
    store: accessStore,
    audit: async () => {},
    shareTargets: async () => ({ people: ['o', 'ad', 'a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase(), email: `${id}@t` })), groups: [] }),
  })
  const drive = createDriveService({ store, blobs: diskBlobStore(dir, Buffer.alloc(32, 7)), access: port, maxUploadBytes: 1 << 20, locks: memoryEditLockStore() })
  const put = async (folders: DriveFolder[], files: DriveFile[], grants: Grant[]) => {
    await store.insertFolders(folders)
    await store.insertFiles(files)
    accessStore.grants.push(...grants)
  }
  return { store, accessStore, port, drive, put }
}

/** Nested folders, trash, archive, user/group/company grants, Messages folders, a source. */
async function fixture() {
  const w = await world()
  const day = (n: number) => new Date(T0 - n * 86_400_000)
  await w.put(
    [
      folder('A', null, 'a'),
      folder('A1', 'A', 'a'),
      folder('A11', 'A1', 'a'),
      folder('Atrash', 'A', 'a', { trashedAt: at() }),
      folder('AtrashKid', 'Atrash', 'a'),
      folder('Aarch', 'A', 'a', { archivedAt: at(), archivedBy: 'a' }),
      folder('AarchKid', 'Aarch', 'a'),
      folder('B', null, 'b'),
      folder('B1', 'B', 'b'),
      folder('C', null, 'c'),
      folder('Cshared', 'C', 'c'),
      folder('Btrashed', null, 'b', { trashedAt: at() }),
      folder('Barch', null, 'b', { archivedAt: at(), archivedBy: 'b' }),
      folder('M', null, MESSAGES_SYSTEM_OWNER, { name: 'Messages' }),
      folder('conv1', 'M', MESSAGES_SYSTEM_OWNER, { name: 'Conversation' }),
      folder('conv2', 'M', MESSAGES_SYSTEM_OWNER, { name: 'Conversation' }),
      folder('conv3', 'M', MESSAGES_SYSTEM_OWNER, { name: 'Other' }),
      folder('G', null, 'github', { source: 'github', name: 'GitHub' }),
      folder('Grepo', 'G', 'github', { source: 'github' }),
      folder('agentTop', null, 'agent:1'),
    ],
    [
      file('a-top', null, 'a'),
      file('a-in-A', 'A', 'a', { updatedAt: day(3) }),
      file('a-in-A11', 'A11', 'a'),
      file('a-in-trash', 'AtrashKid', 'a'),
      file('a-in-arch', 'AarchKid', 'a'),
      file('a-arch-file', 'A1', 'a', { archivedAt: at(), archivedBy: 'a' }),
      file('a-trashed', 'A1', 'a', { trashedAt: at() }),
      file('b-top', null, 'b'),
      file('b-in-B1', 'B1', 'b', { name: 'Same.txt' }),
      file('b-in-B1-2', 'B1', 'b', { name: 'Same.txt' }),
      file('c-secret', 'C', 'c'),
      file('c-in-shared', 'Cshared', 'c'),
      file('c-company', 'C', 'c', { updatedAt: day(1) }),
      file('b-in-trashed', 'Btrashed', 'b'),
      file('b-in-arch', 'Barch', 'b'),
      file('conv-att', 'conv1', MESSAGES_SYSTEM_OWNER),
      file('g-readme', 'Grepo', 'github', { source: 'github' }),
      file('d-top', null, 'd', { updatedAt: day(2) }),
    ],
    [
      grant('folder', 'A', user('a'), 'manage'),
      grant('folder', 'A', { kind: 'group', groupId: 'design' }, 'view'),
      grant('folder', 'A1', user('b'), 'edit'),
      grant('folder', 'A11', user('d'), 'manage'),
      grant('file', 'a-top', user('a'), 'manage'),
      grant('file', 'a-top', user('c'), 'view'),
      grant('folder', 'Atrash', user('b'), 'manage'),
      grant('folder', 'Aarch', user('d'), 'view'),
      grant('folder', 'B', user('b'), 'manage'),
      grant('folder', 'B', { kind: 'company' }, 'view'),
      grant('folder', 'B1', { kind: 'group', groupId: 'design' }, 'edit'),
      grant('folder', 'C', user('c'), 'manage'),
      grant('folder', 'Cshared', user('a'), 'edit'),
      grant('file', 'c-company', { kind: 'company' }, 'view'),
      grant('folder', 'Btrashed', { kind: 'company' }, 'view'),
      grant('folder', 'Barch', user('a'), 'view'),
      grant('folder', 'conv1', user('a'), 'view'),
      grant('folder', 'conv2', { kind: 'group', groupId: 'design' }, 'view'),
      grant('folder', 'G', { kind: 'company' }, 'view'),
      grant('file', 'd-top', user('d'), 'manage'),
    ],
  )
  return w
}

/** The per-item rules as Drive applied them before batching: one chain walk and one access check per question. */
function reference(store: DriveStore, port: DriveAccessPort) {
  const parentOf = (i: DriveFolder | DriveFile) => ('parentId' in i ? i.parentId : i.folderId)
  async function chainFrom(id: string | null) {
    const out: DriveFolder[] = []
    while (id) {
      const f = (await store.getFolder(id))!
      out.push(f)
      id = f.parentId
    }
    return out
  }
  const sourceRootOf = (item: DriveFolder | DriveFile, chain: DriveFolder[]) => {
    const top = chain[chain.length - 1] ?? item
    return top.source !== null && 'parentId' in top && top.parentId === null ? top : null
  }
  async function allows(actor: Actor, type: ItemType, item: DriveFolder | DriveFile, level: AccessLevel) {
    const chain = await chainFrom(parentOf(item))
    if (level === 'edit' && sourceRootOf(item, chain)) return false
    if (actor.kind === 'agent') return true
    return port.canAccess(actor.userId, { resourceType: type, resourceId: item.id, folderChain: chain.map((f) => f.id) }, level)
  }
  const inTrash = async (id: string | null) => (await chainFrom(id)).some((f) => f.trashedAt !== null)
  async function visible(actor: Actor, items: { folders: DriveFolder[]; files: DriveFile[] }, archived: 'hide' | 'include') {
    const out: Array<{ type: ItemType; id: string; canEdit: boolean; canManage: boolean; archivedAt: Date | null; ownerId: string; parentId: string | null }> = []
    const shown = (f: DriveFolder | DriveFile) => !f.trashedAt && (archived === 'include' || !f.archivedAt)
    for (const [type, list] of [['folder', items.folders], ['file', items.files]] as const)
      for (const f of list as Array<DriveFolder | DriveFile>)
        if (shown(f) && !(await inTrash(parentOf(f))) && (await allows(actor, type, f, 'view')))
          out.push({ type, id: f.id, canEdit: await allows(actor, type, f, 'edit'), canManage: await allows(actor, type, f, 'manage'), archivedAt: f.archivedAt, ownerId: f.ownerId, parentId: parentOf(f) })
    return out
  }
  return {
    visible,
    allows,
    async sharedWithMe(actor: Actor) {
      if (actor.kind !== 'user') return []
      const all = await store.findByName('')
      const v = await visible(actor, { folders: all.folders.filter((f) => f.source === null), files: all.files.filter((f) => f.source === null) }, 'include')
      const seen = new Set(v.map((i) => `${i.type}:${i.id}`))
      return v.filter((i) => !i.archivedAt && i.ownerId !== actor.userId && !(i.parentId && seen.has(`folder:${i.parentId}`)))
    },
  }
}

const rows = (items: ReadonlyArray<Pick<ItemView, 'type' | 'id' | 'canEdit' | 'canManage'>>) => items.map((i) => `${i.type}:${i.id}:${i.canEdit ? 'E' : '-'}${i.canManage ? 'M' : '-'}`)
const sortedRows = (items: Parameters<typeof rows>[0]) => rows(items).sort()

const ACTORS: Actor[] = ['o', 'ad', 'a', 'b', 'c', 'd', 'ghost'].map((userId) => ({ kind: 'user' as const, userId })).concat([{ kind: 'agent', id: 'agent:1' }] as never)
const label = (a: Actor) => (a.kind === 'user' ? a.userId : a.id)

describe('drive listings: batched visibility equals the per-item rules', () => {
  it('a folder’s contents, My drive and every folder the actor can open: same items, same rights', async () => {
    const { store, port, drive } = await fixture()
    const ref = reference(store, port)
    const all = await store.findByName('')
    for (const actor of ACTORS) {
      const top = await store.children(null)
      const mine = (f: { ownerId: string }) => actor.kind === 'agent' || f.ownerId === (actor as { userId: string }).userId
      expect(sortedRows((await drive.listFolder(actor, null)).items), `${label(actor)} top`).toEqual(
        sortedRows(await ref.visible(actor, { folders: top.folders.filter(mine), files: top.files.filter(mine) }, 'hide')),
      )
      for (const f of all.folders) {
        const can = !f.trashedAt && (await ref.allows(actor, 'folder', f, 'view'))
        const listing = await drive.listFolder(actor, f.id).catch((e: { code?: string }) => e.code)
        if (!can || typeof listing === 'string') continue
        expect(sortedRows(listing.items), `${label(actor)} in ${f.id}`).toEqual(sortedRows(await ref.visible(actor, await store.children(f.id), 'hide')))
        expect([listing.canEdit, listing.canManage], `${label(actor)} rights on ${f.id}`).toEqual([await ref.allows(actor, 'folder', f, 'edit'), await ref.allows(actor, 'folder', f, 'manage')])
      }
    }
  })

  it('Shared with me: the top-most items others shared, from grants (user, group, company, inherited), same order', async () => {
    const { store, port, drive } = await fixture()
    const ref = reference(store, port)
    for (const actor of ACTORS) {
      const want = await ref.sharedWithMe(actor)
      const got = await drive.sharedWithMe(actor)
      expect(sortedRows(got), label(actor)).toEqual(sortedRows(want))
      expect(got.map((i) => i.id), `${label(actor)} order`).toEqual(
        [...got].sort((x, y) => (x.type === y.type ? x.name.localeCompare(y.name) : x.type === 'folder' ? -1 : 1)).map((i) => i.id),
      )
    }
    expect((await drive.sharedWithMe({ kind: 'user', userId: 'c' })).map((i) => i.id).sort()).toEqual(['A', 'B', 'a-top', 'conv2'])
    expect((await drive.sharedWithMe({ kind: 'user', userId: 'a' })).map((i) => i.id).sort()).toEqual(['B', 'Cshared', 'c-company', 'conv1'])
  })

  it('Messages folders, source roots and the overview: same items, rights and newest-first order as the per-item rules', async () => {
    const { store, port, drive } = await fixture()
    const ref = reference(store, port)
    const kids = await store.children('M')
    for (const actor of ACTORS) {
      expect(sortedRows(await drive.messagesFolders(actor)), label(actor)).toEqual(sortedRows(await ref.visible(actor, { folders: kids.folders, files: [] }, 'hide')))
      const want: string[] = []
      for (const r of await store.sourceRoots()) if (!r.trashedAt && (await ref.allows(actor, 'folder', r, 'view'))) want.push(r.id)
      expect((await drive.sourceRoots(actor)).map((r) => r.folderId)).toEqual(want)
      const overview = await drive.listOverview(actor)
      for (let i = 1; i < overview.length; i++) expect(overview[i - 1]!.updatedAt.getTime()).toBeGreaterThanOrEqual(overview[i]!.updatedAt.getTime())
      for (const item of overview) {
        const loaded = item.type === 'folder' ? await store.getFolder(item.id) : await store.getFile(item.id)
        expect([item.canEdit, item.canManage], `${label(actor)} ${item.id}`).toEqual([await ref.allows(actor, item.type, loaded!, 'edit'), await ref.allows(actor, item.type, loaded!, 'manage')])
      }
    }
    expect((await drive.messagesFolders({ kind: 'user', userId: 'c' })).map((i) => i.id)).toEqual(['conv2'])
    expect((await drive.listOverview({ kind: 'user', userId: 'd' })).slice(0, 2).map((i) => i.id)).toEqual(['G', 'conv2'])
  })

  it('describeItems: owner names, shared (managers only) and read-only source, as before', async () => {
    const { store, port, drive } = await fixture()
    const ref = reference(store, port)
    const all = await store.findByName('')
    const items = [
      ...all.folders.map((f) => ({ type: 'folder' as const, id: f.id, ownerId: f.ownerId })),
      ...all.files.map((f) => ({ type: 'file' as const, id: f.id, ownerId: f.ownerId })),
    ] as ItemView[]
    for (const actor of ACTORS) {
      const got = await drive.describeItems(actor, items)
      for (const item of items) {
        const loaded = item.type === 'folder' ? (await store.getFolder(item.id))! : (await store.getFile(item.id))!
        const manages = await ref.allows(actor, item.type, loaded, 'manage')
        const isSourceRoot = item.id === 'G'
        const shared = manages
          ? (await port.listGrants(item.type, item.id)).some(
              (g) => !(g.subject.kind === 'user' && g.subject.userId === item.ownerId) && !(isSourceRoot && g.subject.kind === 'company' && g.level === 'view'),
            )
          : null
        expect(got[`${item.type}:${item.id}`]!.shared, `${label(actor)} ${item.id}`).toBe(shared)
      }
      expect(got['file:g-readme']).toEqual({ ownerName: 'GitHub', shared: actor.kind === 'agent' || ['o', 'ad'].includes((actor as { userId: string }).userId) ? false : null, readOnlyFrom: 'GitHub' })
      expect(got['folder:conv1']!.ownerName).toBe('Messages')
      expect(got['folder:A']!.ownerName).toBe('A')
    }
  })

  it('search and trash: same items, rights and archive marks', async () => {
    const { store, port, drive } = await fixture()
    const ref = reference(store, port)
    for (const actor of ACTORS) {
      const found = await drive.search(actor, 'a')
      expect(sortedRows(found), label(actor)).toEqual(sortedRows(await ref.visible(actor, await store.findByName('a'), 'include')))
      for (const i of found) {
        let above = false
        for (let id = i.parentId; id; ) {
          const f = (await store.getFolder(id))!
          if (f.archivedAt && (await ref.allows(actor, 'folder', f, 'view'))) above = true
          id = f.parentId
        }
        expect(i.inArchive, `${label(actor)} ${i.id}`).toBe(i.archivedAt !== null || above)
      }
      const all = await store.findByName('')
      const want: string[] = []
      for (const [type, list] of [['folder', all.folders], ['file', all.files]] as const)
        for (const f of list as Array<DriveFolder | DriveFile>)
          if (f.trashedAt && (await ref.allows(actor, type, f, 'edit'))) want.push(`${type}:${f.id}:E${(await ref.allows(actor, type, f, 'manage')) ? 'M' : '-'}`)
      expect(sortedRows(await drive.trash(actor)), `${label(actor)} trash`).toEqual(want.sort())
    }
  })
})

/** Counts every read Drive's store and the access store answer. */
function counting<T extends object>(target: T): { proxy: T; count: () => number } {
  let n = 0
  const proxy = new Proxy(target, {
    get(obj, key, recv) {
      const v = Reflect.get(obj, key, recv)
      if (typeof v !== 'function' || key === 'transaction') return v
      return (...args: unknown[]) => {
        n++
        return (v as (...a: unknown[]) => unknown).apply(obj, args)
      }
    },
  })
  return { proxy, count: () => n }
}

async function scaled(n: number) {
  const dir = await mkdtemp(join(tmpdir(), 'drive-scale-'))
  dirs.push(dir)
  const raw = memoryDriveStore()
  const rawAccess = memoryAccessStore({ users: { o: 'owner', a: 'member', b: 'member', c: 'member' }, groups: { design: ['c'] } })
  const store = counting(raw)
  const accessStore = counting(rawAccess)
  const access = createAccess({ store: accessStore.proxy, audit: async () => {} })
  access.registerResourceResolver('folder', async (id) => (await store.proxy.getFolder(id)) !== null, async (ids) => new Set((await store.proxy.getFolders([...ids])).map((f) => f.id)))
  access.registerResourceResolver('file', async (id) => (await store.proxy.getFile(id)) !== null, async (ids) => new Set((await store.proxy.getFiles([...ids])).map((f) => f.id)))
  const port = contractDriveAccess({ access, store: accessStore.proxy, audit: async () => {}, shareTargets: async () => ({ people: [], groups: [] }) })
  const drive = createDriveService({ store: store.proxy, blobs: diskBlobStore(dir, Buffer.alloc(32, 7)), access: port, maxUploadBytes: 1 << 20, locks: memoryEditLockStore() })
  const folders = [folder('B', null, 'b'), folder('B1', 'B', 'b'), folder('B2', 'B1', 'b'), folder('M', null, MESSAGES_SYSTEM_OWNER), folder('G', null, 'github', { source: 'github' })]
  const files: DriveFile[] = []
  const grants: Grant[] = [grant('folder', 'B', { kind: 'company' }, 'view'), grant('folder', 'G', { kind: 'company' }, 'view')]
  for (let i = 0; i < n; i++) {
    folders.push(folder(`conv${i}`, 'M', MESSAGES_SYSTEM_OWNER))
    grants.push(grant('folder', `conv${i}`, { kind: 'group', groupId: 'design' }, 'view'))
    files.push(file(`mine${i}`, null, 'c'), file(`deep${i}`, 'B2', 'b'), file(`shared${i}`, null, 'a'))
    grants.push(grant('file', `mine${i}`, user('c'), 'manage'), grant('file', `shared${i}`, user('c'), 'view'))
  }
  await raw.insertFolders(folders)
  await raw.insertFiles(files)
  rawAccess.grants.push(...grants)
  return { drive, reads: () => store.count() + accessStore.count() }
}

describe('drive listings: reads do not grow with the number of items', () => {
  for (const [what, load] of [
    ['the overview (with its descriptions)', async (d: Awaited<ReturnType<typeof scaled>>['drive'], actor: Actor) => d.describeItems(actor, await d.listOverview(actor))],
    ['a deep folder (with its descriptions)', async (d: Awaited<ReturnType<typeof scaled>>['drive'], actor: Actor) => d.describeItems(actor, (await d.listFolder(actor, 'B2')).items)],
    ['search', async (d: Awaited<ReturnType<typeof scaled>>['drive'], actor: Actor) => d.search(actor, 'e')],
  ] as const) {
    it(`${what}: 2,000 items take the same reads as 20`, async () => {
      for (const actor of [user('c'), user('o')] as Actor[]) {
        const small = await scaled(20)
        await load(small.drive, actor)
        const big = await scaled(2_000)
        const before = big.reads()
        const result = await load(big.drive, actor)
        expect(Object.keys(result).length).toBeGreaterThan(0)
        const smallReads = small.reads()
        expect(big.reads() - before, `${what} as ${label(actor)}`).toBe(smallReads)
        expect(smallReads).toBeLessThan(60)
      }
    })
  }
})

