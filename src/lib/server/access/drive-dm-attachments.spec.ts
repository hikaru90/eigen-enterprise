// Drive over the core's REAL access contract, which the module reaches only through ctx.access /
// ctx.accessResources. Drive ships from its own repo (modules.lock.json): its verified bundle runs
// here with createAccess over the memory access store as ctx.access, its tables on the test
// database inside one transaction per test (rolled back), reached through its ports, tools and pages.
import postgres from 'postgres'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessError, createAccess, type Grant } from '$lib/server/access'
import { memoryAccessStore } from '$lib/server/access/memory-store'
import { bindPortActivations, clearPorts, getPort } from '$lib/module-host/ports'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { loadDriveBundle, type DriveBundle } from '$lib/server/drive-files/drive-bundle-fixture'
import { sharedTestDriveStore } from '$lib/server/drive-files/test-store'

/**
 * Owner, 2026-12-09: admins (and the owner) see all of Drive, except DM attachments, which are
 * the DM's participants' alone. Through the REAL access contract: the DM's folder is marked
 * participant-only (Messages' folder row for a `dm` conversation), so the admin override stops there.
 */

type Actor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }
type Item = { id: string; name: string; type: 'folder' | 'file' }
type Drive = {
  createFolder(actor: Actor, parentId: string | null, name: string): Promise<Item>
  upload(actor: Actor, folderId: string | null, file: { name: string; bytes: Uint8Array; mime: string }): Promise<Item>
  readText(actor: Actor, fileId: string): Promise<{ content: string }>
  readFile(actor: Actor, fileId: string): Promise<{ bytes: Uint8Array }>
  setGrants(actor: Actor, type: 'folder' | 'file', id: string, grants: Array<{ subject: Grant['subject']; level: Grant['level'] }>): Promise<unknown>
  fileInfo(actor: Actor, fileId: string): Promise<{ canManage: boolean }>
}
/** One of Drive's pages (its +page.server load), as the module host serves it. */
type Route = { pattern: string; page?: { load?: (event: unknown) => Promise<Record<string, unknown>> } }

/** Drive's system owners (its service's MESSAGES_SYSTEM_OWNER and BRAIN_SYSTEM_READER). */
const MESSAGES_SYSTEM_OWNER = 'messages'
const BRAIN_SYSTEM_READER = 'brain'

const DATABASE_URL = process.env.DATABASE_URL?.trim()

describe.skipIf(!DATABASE_URL)('DM attachments are the participants’ alone (not the owner/admin override)', () => {
  let sql: postgres.Sql
  let bundle: DriveBundle
  let drive: Drive
  let routes: Route[]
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
    if (!open) throw new Error('drive-dm-attachments spec: no open transaction')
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
  const messages: Actor = { kind: 'agent', id: MESSAGES_SYSTEM_OWNER }
  const text = (s: string) => new TextEncoder().encode(s)

  /** A Drive page's load as the signed-in member `userId` (what the browser gets). */
  async function page<T>(pattern: string, userId: string, opts: { q?: string; id?: string } = {}): Promise<T> {
    const route = routes.find((r) => r.pattern === pattern)
    if (!route?.page?.load) throw new Error(`drive bundle has no page ${pattern}`)
    const url = new URL(`http://test.local${pattern.replace('[id]', opts.id ?? '')}`)
    if (opts.q) url.searchParams.set('q', opts.q)
    return (await route.page.load({ locals: { user: { id: userId } }, url, params: { id: opts.id }, depends: () => {} })) as T
  }
  // The test database is one company shared by every spec: the owner and admins also see what other
  // specs committed there, so their listings are checked for this test's items only.
  /** Drive's search as `userId` (the overview page's ?q=). */
  const search = async (userId: string, q: string) => (await page<{ results: Item[] }>('/drive', userId, { q })).results
  /** Drive's Messages folders as `userId` (the Messages page). */
  const messagesFolders = async (userId: string) => (await page<{ items: Item[] }>('/drive/messages', userId)).items
  /** A tool as an agent (not a member): Drive's actor is then { kind: 'agent' }. */
  async function asAgent<T>(name: string, agentId: string, input: unknown): Promise<T> {
    const tool = bundle.tools.find((t) => t.name === name)!
    return (await tool.handler({ principal: { id: agentId, kind: 'agent', roles: ['agent'] }, requestId: `agent-${agentId}` }, tool.inputSchema.parse(input))) as T
  }

  async function setup() {
    world = {
      store: memoryAccessStore({ users: { o: 'owner', adm: 'admin', bea: 'member', carl: 'member', m: 'member' }, grants: [] }),
      audit: vi.fn(async () => {}),
    }
    const store = world.store

    // What Messages does on a DM's first attachment (messages/service.ts conversationFolder).
    const root = await drive.createFolder(messages, null, 'Messages')
    const dm = await drive.createFolder(messages, root.id, 'DM · Bea, Carl')
    await access.initializeGrants('bea', 'folder', dm.id, [
      { subject: { kind: 'user', userId: 'bea' }, level: 'edit' },
      { subject: { kind: 'user', userId: 'carl' }, level: 'edit' },
    ])
    store.participantOnly.add(dm.id)
    const file = await drive.upload(u('bea'), dm.id, { name: 'contract-draft.txt', bytes: text('just between us'), mime: 'text/plain' })

    // An ordinary Drive item a member keeps to themself.
    const mine = await drive.createFolder(u('m'), null, 'Mine')
    const memo = await drive.upload(u('m'), mine.id, { name: 'memo-draft.txt', bytes: text('memo'), mime: 'text/plain' })
    return { drive, access, dm, file, mine, memo }
  }

  const list = (userId: string, folderId: string) => bundle.call<{ items: Item[] }>('drive.list', userId, { folder_id: folderId })

  it('participants list, find and read the attachment', async () => {
    const { drive, dm, file } = await setup()
    for (const who of ['bea', 'carl']) {
      expect((await list(who, dm.id)).items.map((i) => i.name)).toEqual(['contract-draft.txt'])
      expect((await search(who, 'contract')).map((i) => i.id)).toEqual([file.id])
      expect(new TextDecoder().decode((await drive.readFile(u(who), file.id)).bytes)).toBe('just between us')
    }
    expect((await messagesFolders('carl')).map((f) => f.id)).toEqual([dm.id])
  })

  it('an admin and the owner cannot list, search, read, open the sharing of, or re-share it', async () => {
    const { drive, dm, file } = await setup()
    for (const who of ['adm', 'o']) {
      expect((await messagesFolders(who)).filter((f) => f.id === dm.id)).toEqual([])
      await expect(list(who, dm.id)).rejects.toMatchObject({ code: 'not_found' })
      expect((await search(who, 'contract')).filter((i) => i.id === file.id)).toEqual([])
      await expect(drive.readFile(u(who), file.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(drive.fileInfo(u(who), file.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(bundle.call('drive.get_sharing', who, { type: 'folder', id: dm.id })).rejects.toBeTruthy()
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
    await expect(asAgent('drive.read', 'agent:1', { file_id: file.id })).rejects.toMatchObject({ code: 'not_found' })
    const brain: Actor = { kind: 'agent', id: BRAIN_SYSTEM_READER }
    expect((await drive.readText(brain, file.id)).content).toBe('just between us')
  })

  it('ordinary Drive items stay visible to admins and the owner, and to agents', async () => {
    const { drive, access, mine, memo } = await setup()
    for (const who of ['adm', 'o']) {
      expect((await list(who, mine.id)).items.map((i) => i.name)).toEqual(['memo-draft.txt'])
      expect((await search(who, 'memo-draft')).filter((i) => i.id === memo.id).map((i) => i.id)).toEqual([memo.id])
      expect(await drive.fileInfo(u(who), memo.id)).toMatchObject({ canManage: true })
    }
    expect((await asAgent<{ items: Item[] }>('drive.list', 'agent:1', { folder_id: mine.id })).items.map((i) => i.id)).toEqual([memo.id])
    expect(await access.canAccess('adm', 'folder', mine.id, 'manage')).toBe(true)
  })
})
