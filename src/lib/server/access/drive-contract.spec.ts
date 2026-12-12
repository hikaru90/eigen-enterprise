// Drive over the core's REAL access contract, which the module reaches only through ctx.access /
// ctx.accessResources. Drive ships from its own repo (modules.lock.json): its verified bundle runs
// here with createAccess over the memory access store as ctx.access, its tables on the test
// database inside one transaction per test (rolled back), reached through its ports and tools.
import postgres from 'postgres'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessError, createAccess, type Grant } from '$lib/server/access'
import { memoryAccessStore } from '$lib/server/access/memory-store'
import { bindPortActivations, clearPorts, getPort } from '$lib/module-host/ports'
import { loadDriveBundle, type DriveBundle } from '$lib/server/drive-files/drive-bundle-fixture'
import { sharedTestDriveStore } from '$lib/server/drive-files/test-store'

/** Drive through the REAL access contract (createAccess + its memory store): chain inheritance, groups, audit, resolvers. */

type Actor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }
type Item = { id: string; name: string; type: 'folder' | 'file' }
type Drive = {
  createFolder(actor: Actor, parentId: string | null, name: string): Promise<Item>
  createDocument(actor: Actor, folderId: string | null, kind: 'md', name: string): Promise<Item>
  readText(actor: Actor, fileId: string): Promise<{ content: string }>
  writeText(actor: Actor, fileId: string, content: string): Promise<unknown>
  rename(actor: Actor, type: 'folder' | 'file', id: string, name: string): Promise<Item>
  setGrants(actor: Actor, type: 'folder' | 'file', id: string, grants: Array<{ subject: Grant['subject']; level: Grant['level'] }>): Promise<unknown>
  moveToTrash(actor: Actor, type: 'folder' | 'file', id: string): Promise<unknown>
  fileInfo(actor: Actor, fileId: string): Promise<{ canManage: boolean }>
}
type SourceWriter = {
  ensureRoot(source: string, name: string): Promise<{ folderId: string }>
  upsertFolder(source: string, key: string, parentKey: string | null, name: string): Promise<string>
  upsertText(source: string, key: string, parentKey: string | null, name: string, text: string): Promise<{ fileId: string }>
  remove(source: string, keyPrefix: string): Promise<number>
}

const DATABASE_URL = process.env.DATABASE_URL?.trim()

describe.skipIf(!DATABASE_URL)('drive over the real access contract', () => {
  let sql: postgres.Sql
  let bundle: DriveBundle
  let drive: Drive
  let writer: SourceWriter
  // This test's world: the access store and audit the contract runs over, and the open transaction.
  let world: { store: ReturnType<typeof memoryAccessStore>; audit: ReturnType<typeof vi.fn> }
  let conn: postgres.ReservedSql | null = null
  let savepoints = 0

  // The store the contract reads is the current test's, looked up on every call (a spy on it sees them).
  const store = new Proxy({} as ReturnType<typeof memoryAccessStore>, {
    get: (_, key) => (...args: unknown[]) => (world.store as unknown as Record<string | symbol, (...a: unknown[]) => unknown>)[key]!(...args),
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
      directory: { ...(ctx.directory as object), members: async () => [], groups: async () => [] },
      memoryDocuments: { isMemoryDocument: async () => false, reindexMemoryDocument: async () => {} },
      // Drive's tables in this test's transaction; Drive's own transactions become savepoints in it.
      companyHandle: { current: async () => handle() },
    }))
    bindPortActivations({ get: async () => true })
    drive = await getPort<Drive>('drive.files')
    writer = await getPort<SourceWriter>('drive.source-writer')
  })

  afterAll(async () => {
    bundle?.stop()
    clearPorts()
    await sql?.end()
  })

  // One reserved connection per test inside BEGIN … ROLLBACK: nothing Drive writes outlives the test.
  beforeEach(async () => {
    conn = await sql.reserve()
    await conn`begin`
  })
  afterEach(async () => {
    await conn!`rollback`
    conn!.release()
    conn = null
  })

  /** The open connection as Drive's handle (drizzle-ready like the core's request handle: the pool's options; begin/savepoint are savepoints in the test's transaction). */
  function handle(): postgres.Sql {
    const open = conn
    if (!open) throw new Error('drive-contract spec: no open transaction')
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
    const proxy: postgres.Sql = new Proxy(open, {
      get: (t, k, r) => (k === 'begin' || k === 'savepoint' ? nested : k === 'options' ? sql.options : Reflect.get(t, k, r)),
    }) as unknown as postgres.Sql
    return proxy
  }

  const u = (userId: string): Actor => ({ kind: 'user', userId })
  // The source's id is this run's own: the test database is shared, and a source root is found by its source.
  const REPOS = `repos-${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`

  function setup() {
    world = {
      store: memoryAccessStore({ users: { o: 'owner', a: 'member', b: 'member', c: 'member' }, groups: { design: ['c'] }, grants: [] }),
      audit: vi.fn(async () => {}),
    }
    const call = <T>(name: string, userId: string, input: unknown) => bundle.call<T>(name, userId, input)
    return { drive, audit: world.audit, store: world.store, writer, call }
  }

  it('a member creating a folder becomes its manager through the contract (initializeGrants)', async () => {
    const { drive, store } = setup()
    const f = await drive.createFolder(u('a'), null, 'Mine')
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: f.id }])).toEqual([
      { resourceType: 'folder', resourceId: f.id, subject: { kind: 'user', userId: 'a' }, level: 'manage' },
    ])
  })

  it('the creator shares a folder (audited as them); view inherits through the chain, edit lets a group rename', async () => {
    const { drive, audit, call } = setup()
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
    expect((await call<{ items: Item[] }>('drive.shared_with_me', 'b', {})).items.map((i) => i.name)).toEqual(['Projects'])
    expect(await drive.fileInfo(u('o'), doc.id)).toMatchObject({ canManage: true })
  })

  it('a member without manage cannot share; unknown members are refused plainly; delete forever drops the grants', async () => {
    const { drive, store, call } = setup()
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
    await call('drive.delete_forever', 'a', { type: 'folder', id: f.id })
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: f.id }])).toEqual([])
  })
  it('a source root gets its company view grant from the system (audited as the source); members view, nobody edits', async () => {
    const { drive, audit, store, writer } = setup()
    const root = await writer.ensureRoot(REPOS, 'GitHub')
    const page = await writer.upsertText(REPOS, 'p', null, 'Overview.md', '# hi')
    expect(await store.grantsOn([{ resourceType: 'folder', resourceId: root.folderId }])).toEqual([
      { resourceType: 'folder', resourceId: root.folderId, subject: { kind: 'company' }, level: 'view' },
    ])
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: REPOS,
      payload: { resourceType: 'folder', resourceId: root.folderId, before: [], after: [{ subject: 'company', level: 'view' }] },
    })
    expect((await drive.readText(u('b'), page.fileId)).content).toBe('# hi')
    await expect(drive.writeText(u('o'), page.fileId, 'x')).rejects.toMatchObject({ code: 'forbidden' })
    // The owner can still narrow it with normal sharing.
    await drive.setGrants(u('o'), 'folder', root.folderId, [])
    await expect(drive.readText(u('b'), page.fileId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('removing a source prefix drops the grants of all doomed items in one lookup, audited as the source', async () => {
    const { drive, audit, store, writer } = setup()
    await writer.ensureRoot(REPOS, 'GitHub')
    const repo = await writer.upsertFolder(REPOS, 'repo:1', null, 'acme')
    const docs = await writer.upsertFolder(REPOS, 'repo:1/docs', 'repo:1', 'docs')
    const page = await writer.upsertText(REPOS, 'repo:1/docs/a.md', 'repo:1/docs', 'a.md', 'a')
    await drive.setGrants(u('o'), 'folder', docs, [{ subject: { kind: 'user', userId: 'b' }, level: 'view' }])
    await drive.setGrants(u('o'), 'file', page.fileId, [{ subject: { kind: 'group', groupId: 'design' }, level: 'view' }])
    audit.mockClear()
    const grantsOn = vi.spyOn(store, 'grantsOn')

    expect(await writer.remove(REPOS, 'repo:1')).toBe(3)
    expect(grantsOn).toHaveBeenCalledTimes(1)
    for (const [type, id] of [['folder', repo], ['folder', docs], ['file', page.fileId]] as const)
      expect(await store.grantsOn([{ resourceType: type, resourceId: id }])).toEqual([])
    expect(audit).toHaveBeenCalledTimes(2)
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: REPOS,
      payload: { resourceType: 'folder', resourceId: docs, before: [{ subject: 'user:b', level: 'view' }], after: [] },
    })
  })
})
