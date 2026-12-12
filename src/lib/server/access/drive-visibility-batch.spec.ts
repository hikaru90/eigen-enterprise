// Drive over the core's REAL access contract, which the module reaches only through ctx.access /
// ctx.accessResources. Drive ships from its own repo (modules.lock.json): its verified bundle runs
// here with createAccess over the memory access store as ctx.access, its tables on the test
// database inside one transaction per test (rolled back), reached through its tools, ports and pages.
import postgres from 'postgres'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessError, createAccess, type AccessLevel, type Grant } from '$lib/server/access'
import { memoryAccessStore } from '$lib/server/access/memory-store'
import { bindPortActivations, clearPorts, getPort } from '$lib/module-host/ports'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { loadDriveBundle, type DriveBundle } from '$lib/server/drive-files/drive-bundle-fixture'
import { sharedTestDriveStore } from '$lib/server/drive-files/test-store'

/**
 * Drive's listings decide visibility and rights for many items at once (one
 * folder-chain read, one grant read). These specs pin that the batched
 * answers are exactly what the per-item rules give (a reference copy of the
 * per-item algorithm below), and that a listing's reads don't grow with the
 * number of items.
 *
 * The test database is one company shared by every spec: the owner, admins and agents also see
 * what other specs committed there, so every listing is compared on this test's items only.
 */

type Actor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }
type ItemType = 'folder' | 'file'
/** Drive's rows (drive_folder / drive_file) as its store reads them. */
type DriveFolder = { id: string; parentId: string | null; name: string; ownerId: string; createdAt: Date; updatedAt: Date; trashedAt: Date | null; archivedAt: Date | null; archivedBy: string | null; source: string | null }
type DriveFile = Omit<DriveFolder, 'parentId'> & { folderId: string | null; mime: string; size: number; sha256: string; contentDate: Date | null; contentDateKind: 'taken' | 'created' | null }
/** An item as Drive's listings show it. */
type ItemView = { type: ItemType; id: string; name: string; ownerId: string; parentId: string | null; canEdit: boolean; canManage: boolean; archivedAt: Date | null; updatedAt: Date; inArchive?: boolean }
type Listing = { items: ItemView[]; canEdit: boolean; canManage: boolean }
type Description = { ownerName: string | null; shared: boolean | null; readOnlyFrom: string | null }
type DrivePort = { sourceRoots(actor: Actor): Promise<Array<{ folderId: string; name: string }>> }
/** One of Drive's pages (its +page.server load), as the module host serves it. */
type Route = { pattern: string; page?: { load?: (event: unknown) => Promise<Record<string, unknown>> } }

/** Drive's Messages owner (its service's MESSAGES_SYSTEM_OWNER). */
const MESSAGES_SYSTEM_OWNER = 'messages'
const PEOPLE = ['o', 'ad', 'a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase(), email: `${id}@t` }))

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

/** The fixture's own rows, read as Drive's store reads them (the reference walks these). */
function fixtureStore(folders: DriveFolder[], files: DriveFile[]) {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const fileById = new Map(files.map((f) => [f.id, f]))
  return {
    ids: new Set([...folders.map((f) => `folder:${f.id}`), ...files.map((f) => `file:${f.id}`)]),
    async getFolder(id: string) {
      return byId.get(id) ?? null
    },
    async getFile(id: string) {
      return fileById.get(id) ?? null
    },
    async children(parentId: string | null) {
      return { folders: folders.filter((f) => f.parentId === parentId), files: files.filter((f) => f.folderId === parentId) }
    },
    async findByName(q: string) {
      const has = (n: string) => n.toLowerCase().includes(q.toLowerCase())
      return { folders: folders.filter((f) => has(f.name)), files: files.filter((f) => has(f.name)) }
    },
    async sourceRoots() {
      return folders.filter((f) => f.source !== null && f.parentId === null)
    },
  }
}
type FixtureStore = ReturnType<typeof fixtureStore>

const DATABASE_URL = process.env.DATABASE_URL?.trim()

describe.skipIf(!DATABASE_URL)('drive listings over the real access contract', () => {
  let sql: postgres.Sql
  let bundle: DriveBundle
  let drive: DrivePort
  let routes: Route[]
  // This test's world: the access store and audit the contract runs over, and the open transaction.
  let world: { store: ReturnType<typeof memoryAccessStore>; audit: ReturnType<typeof vi.fn> }
  let conn: postgres.ReservedSql | null = null
  let savepoints = 0
  let statements = 0
  let accessReads = 0

  // The store the contract reads is the current test's, looked up on every call (a spy on it sees them).
  const store = new Proxy({} as ReturnType<typeof memoryAccessStore>, {
    get: (_, key) => (...args: unknown[]) => {
      accessReads++
      return (world.store as unknown as Record<string | symbol, (...a: unknown[]) => unknown>)[key]!(...args)
    },
  })
  const access = createAccess({ store, audit: (e) => world.audit(e) })

  beforeAll(async () => {
    process.env.DRIVE_STORAGE_DIR ??= sharedTestDriveStore()
    sql = postgres(DATABASE_URL!, { max: 2, prepare: false })
    bundle = await loadDriveBundle((ctx) => ({
      ...ctx,
      access: {
        canAccess: access.canAccess,
        canAccessMany: access.canAccessMany,
        listGrants: access.listGrants,
        setGrants: access.setGrants,
        initializeGrants: access.initializeGrants,
        grantsOn: (targets: Parameters<typeof store.grantsOn>[0]) => store.grantsOn(targets),
        registerResourceResolver: async (...a: Parameters<typeof access.registerResourceResolver>) => access.registerResourceResolver(...a),
        errorCode: (err: unknown) => (err instanceof AccessError ? err.code : null),
      },
      accessResources: {
        effectiveLevels: access.effectiveLevels,
        grantedResources: access.grantedResources,
        participantOnlyFolders: access.participantOnlyFolders,
        replaceGrants: (...a: Parameters<typeof store.replaceGrants>) => store.replaceGrants(...a),
        audit: (e: unknown) => world.audit(e),
      },
      directory: { ...(ctx.directory as object), members: async () => PEOPLE, groups: async () => [] },
      memoryDocuments: { isMemoryDocument: async () => false, reindexMemoryDocument: async () => {} },
      // Drive's tables in this test's transaction; Drive's own transactions become savepoints in it.
      companyHandle: { current: async () => handle() },
    }))
    bindPortActivations({ get: async () => true })
    drive = await getPort<DrivePort>('drive.files')
    routes = ((await loadOfficialDefinition('drive')) as unknown as { routes: Route[] }).routes
  })

  afterAll(async () => {
    bundle?.stop()
    clearPorts()
    await sql?.end()
  })

  // One reserved connection per test inside BEGIN … ROLLBACK: nothing Drive writes outlives the test.
  beforeEach(async () => {
    conn = await sql.reserve()
    // One snapshot for the whole test (repeatable read): rows other specs commit in parallel stay out of
    // it, so what the owner (who sees all of Drive) reads is the same for the small and the big world.
    await conn`begin isolation level repeatable read`
    await conn`select 1`
  })
  afterEach(async () => {
    await conn!`rollback`
    conn!.release()
    conn = null
  })

  /**
   * One read per store call, as Drive's store makes them: its store splits an id list into
   * statements of IN_CHUNK (5,000) ids each, so a statement that continues a full chunk of the same
   * query is the same read. Without this, the owner (who sees all of Drive, other specs' committed
   * rows too) would count one more read whenever the shared database pushes a listing past 5,000 ids.
   */
  const DRIVE_IN_CHUNK = 5_000
  const fullChunk = new Map<string, boolean>()
  function countStatement(query: string) {
    const groups = query.match(/\$\d+(?:\s*,\s*\$\d+)*/g) ?? []
    const widest = Math.max(0, ...groups.map((g) => g.split(',').length))
    const shape = query.replace(/\$\d+(?:\s*,\s*\$\d+)*/g, '$…')
    if (!fullChunk.get(shape)) statements++
    fullChunk.set(shape, widest === DRIVE_IN_CHUNK)
  }

  /** The open connection as Drive's handle (drizzle-ready like the core's request handle: the pool's options; begin/savepoint are savepoints in the test's transaction). */
  function handle(): postgres.Sql {
    const open = conn
    if (!open) throw new Error('drive-visibility-batch spec: no open transaction')
    const nested = async (fn: (s: unknown) => unknown) => {
      const name = `sp${++savepoints}`
      await open.unsafe(`savepoint ${name}`)
      try {
        const out = await fn(proxy)
        await open.unsafe(`release savepoint ${name}`)
        return out
      } catch (err) {
        await open.unsafe(`rollback to savepoint ${name}`)
        throw err
      }
    }
    // Every statement Drive sends is counted (a tagged query or drizzle's unsafe); the savepoints are the spec's.
    const proxy: postgres.Sql = new Proxy(open, {
      apply: (t, self, args) => {
        statements++
        return Reflect.apply(t, self, args)
      },
      get: (t, k, r) => {
        if (k === 'begin' || k === 'savepoint') return nested
        if (k === 'options') return sql.options
        if (k === 'unsafe')
          return (...a: unknown[]) => {
            countStatement(String(a[0]))
            return (open.unsafe as (...x: unknown[]) => unknown)(...a)
          }
        return Reflect.get(t, k, r)
      },
    }) as unknown as postgres.Sql
    return proxy
  }

  /** Inserts Drive rows into this test's transaction (as Drive's own tables hold them). */
  async function insertRows(folders: DriveFolder[], files: DriveFile[]) {
    const open = conn!
    // As text: drizzle makes the shared options' timestamp serializers pass strings through.
    const t = (d: Date | null) => d?.toISOString() ?? null
    const f = folders.map((x) => ({ id: x.id, parent_id: x.parentId, name: x.name, owner_id: x.ownerId, created_at: t(x.createdAt), updated_at: t(x.updatedAt), trashed_at: t(x.trashedAt), archived_at: t(x.archivedAt), archived_by: x.archivedBy, source: x.source }))
    const g = files.map((x) => ({ id: x.id, folder_id: x.folderId, name: x.name, owner_id: x.ownerId, mime: x.mime, size: x.size, sha256: x.sha256, created_at: t(x.createdAt), updated_at: t(x.updatedAt), trashed_at: t(x.trashedAt), archived_at: t(x.archivedAt), archived_by: x.archivedBy, source: x.source, content_date: t(x.contentDate), content_date_kind: x.contentDateKind }))
    for (let i = 0; i < f.length; i += 2000) await open`insert into drive_folder ${open(f.slice(i, i + 2000))}`
    for (let i = 0; i < g.length; i += 2000) await open`insert into drive_file ${open(g.slice(i, i + 2000))}`
  }

  /** A Drive page's load as the signed-in member `userId` (what the browser gets). */
  async function page<T>(pattern: string, userId: string, opts: { q?: string; id?: string } = {}): Promise<T> {
    const route = routes.find((r) => r.pattern === pattern)
    if (!route?.page?.load) throw new Error(`drive bundle has no page ${pattern}`)
    const url = new URL(`http://test.local${pattern.replace('[id]', opts.id ?? '')}`)
    if (opts.q) url.searchParams.set('q', opts.q)
    return (await route.page.load({ locals: { user: { id: userId } }, url, params: { id: opts.id }, depends: () => {} })) as T
  }
  /** A Drive tool as the actor: a member through the registry's member principal, an agent as an agent. */
  async function tool<T>(name: string, actor: Actor, input: unknown): Promise<T> {
    if (actor.kind === 'user') return bundle.call<T>(name, actor.userId, input)
    const t = bundle.tools.find((x) => x.name === name)!
    return (await t.handler({ principal: { id: actor.id, kind: 'agent', roles: ['agent'] }, requestId: `agent-${actor.id}` }, t.inputSchema.parse(input))) as T
  }

  async function world_() {
    world = {
      store: memoryAccessStore({
        users: { o: 'owner', ad: 'admin', a: 'member', b: 'member', c: 'member', d: 'member' },
        groups: { design: ['c', 'd'] },
      }),
      audit: vi.fn(async () => {}),
    }
    const accessStore = world.store
    const put = async (folders: DriveFolder[], files: DriveFile[], grants: Grant[]) => {
      await insertRows(folders, files)
      accessStore.grants.push(...grants)
      return fixtureStore(folders, files)
    }
    return { accessStore, put }
  }

  /** Nested folders, trash, archive, user/group/company grants, Messages folders, a source. */
  async function fixture() {
    const w = await world_()
    const day = (n: number) => new Date(T0 - n * 86_400_000)
    const store = await w.put(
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
    return { ...w, store }
  }

  /** The per-item rules as Drive applied them before batching: one chain walk and one access check per question. */
  function reference(store: FixtureStore) {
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
      return access.canAccess(actor.userId, type, item.id, level, { ancestors: chain.map((f) => f.id) })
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
  /** This test's items of a listing (the shared database holds other specs' too). */
  const ours = <T extends { type: ItemType; id: string }>(store: FixtureStore, items: readonly T[]) => items.filter((i) => store.ids.has(`${i.type}:${i.id}`))

  const ACTORS: Actor[] = ['o', 'ad', 'a', 'b', 'c', 'd', 'ghost'].map((userId) => ({ kind: 'user' as const, userId })).concat([{ kind: 'agent', id: 'agent:1' }] as never)
  const label = (a: Actor) => (a.kind === 'user' ? a.userId : a.id)
  /** A folder's listing as the actor: a member's folder page (items and their rights on the folder); an agent's drive.list (items). */
  async function listFolder(actor: Actor, id: string | null): Promise<Partial<Listing> & { items: ItemView[] }> {
    if (actor.kind === 'agent' || id === null) return tool<{ items: ItemView[] }>('drive.list', actor, id === null ? {} : { folder_id: id })
    return (await page<{ listing: Listing }>('/drive/folder/[id]', actor.userId, { id })).listing
  }

  describe('drive listings: batched visibility equals the per-item rules', () => {
    it('a folder’s contents, My drive and every folder the actor can open: same items, same rights', async () => {
      const { store } = await fixture()
      const ref = reference(store)
      const all = await store.findByName('')
      for (const actor of ACTORS) {
        const top = await store.children(null)
        const mine = (f: { ownerId: string }) => actor.kind === 'agent' || f.ownerId === (actor as { userId: string }).userId
        expect(sortedRows(ours(store, (await listFolder(actor, null)).items)), `${label(actor)} top`).toEqual(
          sortedRows(await ref.visible(actor, { folders: top.folders.filter(mine), files: top.files.filter(mine) }, 'hide')),
        )
        for (const f of all.folders) {
          const can = !f.trashedAt && (await ref.allows(actor, 'folder', f, 'view'))
          const listing = await listFolder(actor, f.id).catch(() => 'refused' as const)
          if (!can || typeof listing === 'string') continue
          expect(sortedRows(listing.items), `${label(actor)} in ${f.id}`).toEqual(sortedRows(await ref.visible(actor, await store.children(f.id), 'hide')))
          // An agent's drive.list answers the items only (the folder's own rights are a member's page).
          if (actor.kind === 'user')
            expect([listing.canEdit, listing.canManage], `${label(actor)} rights on ${f.id}`).toEqual([await ref.allows(actor, 'folder', f, 'edit'), await ref.allows(actor, 'folder', f, 'manage')])
        }
      }
    })

    it('Shared with me: the top-most items others shared, from grants (user, group, company, inherited), same order', async () => {
      const { store } = await fixture()
      const ref = reference(store)
      for (const actor of ACTORS) {
        const want = await ref.sharedWithMe(actor)
        const got = ours(store, (await tool<{ items: Array<ItemView & { name: string }> }>('drive.shared_with_me', actor, {})).items)
        expect(sortedRows(got), label(actor)).toEqual(sortedRows(want))
        expect(got.map((i) => i.id), `${label(actor)} order`).toEqual(
          [...got].sort((x, y) => (x.type === y.type ? x.name.localeCompare(y.name) : x.type === 'folder' ? -1 : 1)).map((i) => i.id),
        )
      }
      const sharedIds = async (userId: string) => ours(store, (await tool<{ items: ItemView[] }>('drive.shared_with_me', user(userId), {})).items).map((i) => i.id).sort()
      expect(await sharedIds('c')).toEqual(['A', 'B', 'a-top', 'conv2'])
      expect(await sharedIds('a')).toEqual(['B', 'Cshared', 'c-company', 'conv1'])
    })

    it('Messages folders, source roots and the overview: same items, rights and newest-first order as the per-item rules', async () => {
      const { store } = await fixture()
      const ref = reference(store)
      const kids = await store.children('M')
      for (const actor of ACTORS) {
        const want: string[] = []
        for (const r of await store.sourceRoots()) if (!r.trashedAt && (await ref.allows(actor, 'folder', r, 'view'))) want.push(r.id)
        expect((await drive.sourceRoots(actor)).map((r) => r.folderId).filter((id) => store.ids.has(`folder:${id}`))).toEqual(want)
        // The Messages folders and the overview are a member's pages.
        if (actor.kind !== 'user') continue
        expect(sortedRows(ours(store, (await page<{ items: ItemView[] }>('/drive/messages', actor.userId)).items)), label(actor)).toEqual(
          sortedRows(await ref.visible(actor, { folders: kids.folders, files: [] }, 'hide')),
        )
        const overview = ours(store, (await page<{ items: ItemView[] }>('/drive', actor.userId)).items)
        for (let i = 1; i < overview.length; i++) expect(overview[i - 1]!.updatedAt.getTime()).toBeGreaterThanOrEqual(overview[i]!.updatedAt.getTime())
        for (const item of overview) {
          const loaded = item.type === 'folder' ? await store.getFolder(item.id) : await store.getFile(item.id)
          expect([item.canEdit, item.canManage], `${label(actor)} ${item.id}`).toEqual([await ref.allows(actor, item.type, loaded!, 'edit'), await ref.allows(actor, item.type, loaded!, 'manage')])
        }
      }
      expect(ours(store, (await page<{ items: ItemView[] }>('/drive/messages', 'c')).items).map((i) => i.id)).toEqual(['conv2'])
      expect(ours(store, (await page<{ items: ItemView[] }>('/drive', 'd')).items).slice(0, 2).map((i) => i.id)).toEqual(['G', 'conv2'])
    })

    it('describeItems: owner names, shared (managers only) and read-only source, as before', async () => {
      const { store, accessStore } = await fixture()
      const ref = reference(store)
      const all = await store.findByName('')
      for (const actor of ACTORS) {
        // Drive describes what its pages list: every page a member opens, merged.
        if (actor.kind !== 'user') continue
        const got: Record<string, Description> = {}
        const take = async (load: Promise<{ describe: Record<string, Description> }>) => Object.assign(got, (await load.catch(() => ({ describe: {} }))).describe)
        for (const p of ['/drive', '/drive/messages', '/drive/shared', '/drive/trash', '/drive/archived']) await take(page(p, actor.userId))
        await take(page('/drive', actor.userId, { q: 'a' }))
        for (const f of all.folders) await take(page('/drive/folder/[id]', actor.userId, { id: f.id }))
        const items = [...all.folders.map((f) => ({ type: 'folder' as const, item: f as DriveFolder | DriveFile })), ...all.files.map((f) => ({ type: 'file' as const, item: f as DriveFolder | DriveFile }))]
        for (const { type, item } of items) {
          const d = got[`${type}:${item.id}`]
          // An item the actor may view and that some page lists is described.
          if (!d) continue
          const manages = await ref.allows(actor, type, item, 'manage')
          const isSourceRoot = item.id === 'G'
          const shared = manages
            ? (await accessStore.grantsOn([{ resourceType: type, resourceId: item.id }])).some(
                (g) => !(g.subject.kind === 'user' && g.subject.userId === item.ownerId) && !(isSourceRoot && g.subject.kind === 'company' && g.level === 'view'),
              )
            : null
          expect(d.shared, `${label(actor)} ${item.id}`).toBe(shared)
        }
        const readme = (await store.getFile('g-readme'))!
        if (await ref.allows(actor, 'file', readme, 'view'))
          expect(got['file:g-readme']).toEqual({ ownerName: 'GitHub', shared: ['o', 'ad'].includes(actor.userId) ? false : null, readOnlyFrom: 'GitHub' })
        if (await ref.allows(actor, 'folder', (await store.getFolder('conv1'))!, 'view')) expect(got['folder:conv1']!.ownerName).toBe('Messages')
        if (await ref.allows(actor, 'folder', (await store.getFolder('A'))!, 'view')) expect(got['folder:A']!.ownerName).toBe('A')
      }
    })

    it('search and trash: same items, rights and archive marks', async () => {
      const { store } = await fixture()
      const ref = reference(store)
      for (const actor of ACTORS) {
        // Search is a member's page (the overview's ?q=).
        if (actor.kind === 'user') {
          const found = ours(store, (await page<{ results: ItemView[] }>('/drive', actor.userId, { q: 'a' })).results)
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
        }
        const all = await store.findByName('')
        const want: string[] = []
        for (const [type, list] of [['folder', all.folders], ['file', all.files]] as const)
          for (const f of list as Array<DriveFolder | DriveFile>)
            if (f.trashedAt && (await ref.allows(actor, type, f, 'edit'))) want.push(`${type}:${f.id}:E${(await ref.allows(actor, type, f, 'manage')) ? 'M' : '-'}`)
        expect(sortedRows(ours(store, (await tool<{ items: ItemView[] }>('drive.list_trash', actor, {})).items)), `${label(actor)} trash`).toEqual(want.sort())
      }
    })
  })

  /** A world of n of each kind of item (its own ids), in a savepoint the caller rolls back. */
  async function scaled(n: number) {
    const p = `s${n}-`
    world = {
      store: memoryAccessStore({ users: { o: 'owner', a: 'member', b: 'member', c: 'member' }, groups: { design: ['c'] } }),
      audit: vi.fn(async () => {}),
    }
    const folders = [folder(`${p}B`, null, 'b'), folder(`${p}B1`, `${p}B`, 'b'), folder(`${p}B2`, `${p}B1`, 'b'), folder(`${p}M`, null, MESSAGES_SYSTEM_OWNER), folder(`${p}G`, null, 'github', { source: 'github' })]
    const files: DriveFile[] = []
    const grants: Grant[] = [grant('folder', `${p}B`, { kind: 'company' }, 'view'), grant('folder', `${p}G`, { kind: 'company' }, 'view')]
    for (let i = 0; i < n; i++) {
      folders.push(folder(`${p}conv${i}`, `${p}M`, MESSAGES_SYSTEM_OWNER))
      grants.push(grant('folder', `${p}conv${i}`, { kind: 'group', groupId: 'design' }, 'view'))
      files.push(file(`${p}mine${i}`, null, 'c'), file(`${p}deep${i}`, `${p}B2`, 'b'), file(`${p}shared${i}`, null, 'a'))
      grants.push(grant('file', `${p}mine${i}`, user('c'), 'manage'), grant('file', `${p}shared${i}`, user('c'), 'view'))
    }
    await insertRows(folders, files)
    world.store.grants.push(...grants)
    return { deep: `${p}B2`, reads: () => statements + accessReads }
  }

  describe('drive listings: reads do not grow with the number of items', () => {
    type Loaded = { describe?: Record<string, unknown>; results?: unknown[] | null }
    for (const [what, load] of [
      ['the overview (with its descriptions)', (userId: string) => page<Loaded>('/drive', userId).then((r) => r.describe!)],
      ['a deep folder (with its descriptions)', (userId: string, deep: string) => page<Loaded>('/drive/folder/[id]', userId, { id: deep }).then((r) => r.describe!)],
      // Search is the overview page's ?q=, which also describes its results; statements are counted, and
      // Drive's store reads ids in chunks of 5,000 per statement, so the query matches 2,000 files (not all 6,000).
      ['search', (userId: string) => page<Loaded>('/drive', userId, { q: 'deep' }).then((r) => r.results!)],
    ] as const) {
      it(`${what}: 2,000 items take the same reads as 20`, async () => {
        for (const userId of ['c', 'o']) {
          await conn!`savepoint scale_small`
          const small = await scaled(20)
          const smallBefore = small.reads()
          await load(userId, small.deep)
          const smallReads = small.reads() - smallBefore
          await conn!`rollback to savepoint scale_small`
          await conn!`savepoint scale_big`
          const big = await scaled(2_000)
          const before = big.reads()
          const result = await load(userId, big.deep)
          expect(Object.keys(result).length).toBeGreaterThan(0)
          expect(big.reads() - before, `${what} as ${userId}`).toBe(smallReads)
          expect(smallReads).toBeLessThan(60)
          await conn!`rollback to savepoint scale_big`
        }
      })
    }
  })
})
