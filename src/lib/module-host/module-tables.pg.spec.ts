import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext } from '$lib/kernel/types'
import {
  dropModuleDb,
  listModuleDbs,
  MODULE_DB_CONNECTION_LIMIT,
  ModuleDatabases,
  moduleDbName,
  provisionModuleDb,
} from '$lib/server/module-db'
import { createOfficialModuleHost } from './boot'
import type { OfficialToolContext } from './loader'
import { applyModuleMigrations } from './migrations'
import { clearLoadedModules } from './mount-table'
import { clearPorts } from './ports'
import { HOST_SURFACE_SHA256 } from './surface.generated'

/**
 * plan/phase-module-tables.md §3.4, the proof: a module with one table installs, upgrades with a
 * second migration, rolls back, and cannot read a core table or another module's schema. On the
 * test DB (DATABASE_URL, migration 0256; skipped without it), with the hand-written bundles in
 * fixtures/tablefix/{0.1.0,0.2.0}, whose tools use ctx.db().
 */

const url = process.env.DATABASE_URL?.trim()
const FIXTURES = join(import.meta.dirname, 'fixtures')
const CACHE = join(process.cwd(), 'node_modules', '.cache', 'module-tables-fixtures')
const PASSWORD = 'cd'.repeat(16)
const ctx: ToolContext = {
  principal: { id: 'u-owner', kind: 'human', roles: ['admin'] },
  requestId: 'r1',
}

function kernel(): OfficialToolContext {
  const activations = new InMemoryActivationStore()
  return {
    registry: new KernelRegistry({ activationStore: activations }),
    modules: new ModuleRegistry(activations),
    activations,
    eventSink: new InMemoryEventSink(),
    approvals: new InMemoryApprovalStore(),
  }
}

let run = 0
function distRoot(): string {
  const root = join(CACHE, `${process.pid}-${Date.now()}-${run++}`)
  mkdirSync(root, { recursive: true })
  cpSync(join(FIXTURES, 'tablefix'), join(root, 'tablefix'), { recursive: true })
  for (const v of ['0.1.0', '0.2.0']) {
    const p = join(root, 'tablefix', v, 'module.json')
    writeFileSync(
      p,
      JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), hostSurface: HOST_SURFACE_SHA256 }),
    )
  }
  writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { tablefix: '0.1.0' } }))
  return root
}

describe('module schema names (pure)', () => {
  it('is mod_ + the kernel id with - as _, and refuses what is not an id', async () => {
    const { moduleDbName, moduleIdOfDbName, moduleDbPassword, moduleDbUrl } = await import(
      '$lib/server/module-db'
    )
    expect(moduleDbName('contacts')).toBe('mod_contacts')
    expect(moduleDbName('x-time-tracking')).toBe('mod_x_time_tracking')
    expect(moduleIdOfDbName('mod_x_time_tracking')).toBe('x-time-tracking')
    expect(moduleIdOfDbName('public')).toBeNull()
    expect(() => moduleDbName('Bad_Id')).toThrow(/not a module id/)
    expect(() => moduleDbName('a"; DROP')).toThrow(/not a module id/)
    // Derived, stable, per module; no key → loud.
    expect(moduleDbPassword('contacts', 'k')).toBe(moduleDbPassword('contacts', 'k'))
    expect(moduleDbPassword('contacts', 'k')).not.toBe(moduleDbPassword('drive', 'k'))
    expect(moduleDbPassword('contacts', 'k')).toMatch(/^[0-9a-f]{64}$/)
    expect(() => moduleDbPassword('contacts', undefined)).toThrow(/TENANT_MASTER_KEY/)
    expect(
      moduleDbUrl({ ownerUrl: 'postgres://os:pw@127.0.0.1:5432/os', name: 'mod_a', password: 'p', database: 'os' }),
    ).toBe('postgres://mod_a:p@127.0.0.1:5432/os')
    expect(
      moduleDbUrl({
        ownerUrl: 'postgres://os:pw@127.0.0.1:5432/os',
        name: 'mod_x_a',
        password: 'p',
        database: 'os',
        socketDir: '/run/postgresql',
      }),
    ).toBe('postgres://mod_x_a:p@localhost/os?host=%2Frun%2Fpostgresql')
  })
})

describe.skipIf(!url)('module tables (Postgres)', () => {
  let owner: postgres.Sql
  let databases: ModuleDatabases
  const quiet = { log: () => {}, logError: () => {} }

  const reset = async () => {
    await databases?.close()
    for (const id of ['tablefix', 'otherfix', 'lintfix', 'x-company-fix']) await dropModuleDb(owner, id)
    await owner`DELETE FROM kernel_official_modules WHERE id = 'tablefix'`
  }

  beforeAll(() => {
    owner = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  beforeEach(async () => {
    await reset()
    databases = new ModuleDatabases({ owner, ownerUrl: url!, password: () => PASSWORD })
    clearLoadedModules()
    clearPorts()
  })
  afterAll(async () => {
    await reset()
    await databases.close()
    clearLoadedModules()
    await owner.end()
    rmSync(CACHE, { recursive: true, force: true })
  })

  it('installs with one table, upgrades with a second migration, rolls back — the data stays', async () => {
    const k = kernel()
    await k.activations.set('tablefix', true)
    const host = createOfficialModuleHost({ kernel: k, sql: owner, databases, root: distRoot(), installedRoot: null, ...quiet })
    expect((await host.loadAll()).failed).toEqual([])

    // Its own schema, owned by its own role, with a fixed connection limit.
    const [role] = await owner`SELECT rolconnlimit, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = 'mod_tablefix'`
    expect(role).toEqual({
      rolconnlimit: MODULE_DB_CONNECTION_LIMIT,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
    })
    const [schema] = await owner`SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = 'mod_tablefix'`
    expect(schema?.owner).toBe('mod_tablefix')
    const tables = async () =>
      (
        await owner`SELECT table_name FROM information_schema.tables WHERE table_schema = 'mod_tablefix' ORDER BY table_name`
      ).map((r) => r.table_name)
    expect(await tables()).toEqual(['items'])
    // Nothing of it landed in the core schema.
    expect((await owner`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'items'`).length).toBe(0)

    // Its tools reach its table through ctx.db().
    await k.registry.execute('tablefix.add', { id: 'a' }, ctx)
    expect(await k.registry.execute('tablefix.count', {}, ctx)).toEqual({ version: '0.1.0', n: 1 })

    // Upgrade: the second migration runs, the row is still there.
    await host.install('tablefix', '0.2.0', 'u-owner')
    expect(await tables()).toEqual(['items', 'notes'])
    await k.registry.execute('tablefix.add', { id: 'b' }, ctx)
    expect(await k.registry.execute('tablefix.count', {}, ctx)).toEqual({ version: '0.2.0', n: 2 })
    const recorded = await owner`SELECT tag FROM drizzle.__ee_module_migrations WHERE module_id = 'tablefix' ORDER BY tag`
    expect(recorded.map((r) => r.tag)).toEqual(['0001_tablefix_items', '0002_tablefix_notes'])

    // Rollback: 0.1.0 runs on the newer tables (they only added).
    await host.rollback('tablefix', 'u-owner')
    await k.registry.execute('tablefix.add', { id: 'c' }, ctx)
    expect(await k.registry.execute('tablefix.count', {}, ctx)).toEqual({ version: '0.1.0', n: 3 })
    expect(await tables()).toEqual(['items', 'notes'])
  })

  it('cannot read a core table, another module schema, or write another module’s bookkeeping', async () => {
    const k = kernel()
    await k.activations.set('tablefix', true)
    const host = createOfficialModuleHost({ kernel: k, sql: owner, databases, root: distRoot(), installedRoot: null, ...quiet })
    expect((await host.loadAll()).failed).toEqual([])
    // Another module with a table of its own.
    const other = await databases.provision('otherfix')
    await applyModuleMigrations({
      sql: databases.sql(other),
      moduleId: 'otherfix',
      schema: other.name,
      migrations: [{ tag: '0001_secret', sql: 'CREATE TABLE "secrets" ("v" text);', hash: 'h1' }],
      log: () => {},
    })
    expect((await owner`SELECT count(*)::int AS n FROM mod_otherfix.secrets`)[0]!.n).toBe(0)

    const read = (table: string) => k.registry.execute('tablefix.read', { table }, ctx)
    await expect(read('items')).resolves.toEqual({ rows: 0 })
    await expect(read('public.kernel_official_modules')).rejects.toThrow(/permission denied for schema public/)
    await expect(read('public.users')).rejects.toThrow(/permission denied/)
    await expect(read('mod_otherfix.secrets')).rejects.toThrow(/permission denied for schema mod_otherfix/)
    await expect(read('drizzle.__drizzle_migrations')).rejects.toThrow(/permission denied/)

    const mine = databases.sql(await databases.provision('tablefix'))
    // Core functions (SECURITY DEFINER ones included) are out of reach too.
    await expect(mine`SELECT public.roadmap_ensure_project('u1')`).rejects.toThrow(/permission denied for schema public/)
    // No table outside its schema, no role games.
    await expect(mine.unsafe('CREATE TABLE public.evil (v text)')).rejects.toThrow(/permission denied/)
    await expect(mine.unsafe('SET ROLE mod_otherfix')).rejects.toThrow(/permission denied/)
    // Its bookkeeping: only its own rows are visible or writable.
    expect((await mine`SELECT DISTINCT module_id FROM drizzle.__ee_module_migrations`).map((r) => r.module_id)).toEqual(['tablefix'])
    await expect(
      mine`INSERT INTO drizzle.__ee_module_migrations (module_id, tag, hash, created_at) VALUES ('otherfix', '9999_fake', 'x', 0)`,
    ).rejects.toThrow(/row-level security/)
    await expect(mine`DELETE FROM drizzle.__ee_module_migrations`).rejects.toThrow(/permission denied/)
  })

  it('refuses a migration that breaks the add-only rule before anything runs, and one that reaches past its schema', async () => {
    const db = await databases.provision('lintfix')
    const sql = databases.sql(db)
    await expect(
      applyModuleMigrations({
        sql,
        moduleId: 'lintfix',
        schema: db.name,
        migrations: [
          { tag: '0001_a', sql: 'CREATE TABLE "a" ("v" text);', hash: 'h1' },
          { tag: '0002_b', sql: 'DROP TABLE "a";', hash: 'h2' },
        ],
        log: () => {},
      }),
    ).rejects.toThrow(/lintfix\/migrations\/0002_b\.sql.*add-only|add-only[\s\S]*0002_b/)
    expect((await owner`SELECT 1 FROM information_schema.tables WHERE table_schema = 'mod_lintfix'`).length).toBe(0)

    // A migration naming a core table runs as the module role: refused by Postgres, rolled back.
    await expect(
      applyModuleMigrations({
        sql,
        moduleId: 'lintfix',
        schema: db.name,
        migrations: [{ tag: '0001_evil', sql: 'CREATE TABLE "mine" ("v" text);\n--> statement-breakpoint\nALTER TABLE public.users ADD COLUMN evil text;', hash: 'h3' }],
        log: () => {},
      }),
    ).rejects.toThrow(/rolled back[\s\S]*permission denied|permission denied/)
    expect((await owner`SELECT 1 FROM information_schema.tables WHERE table_schema = 'mod_lintfix'`).length).toBe(0)
    expect((await owner`SELECT 1 FROM drizzle.__ee_module_migrations WHERE module_id = 'lintfix'`).length).toBe(0)
  })

  it('a company module reaches its own tables with the SDK’s db helper (no dependencies), and nothing else', async () => {
    const { connectModuleDb, moduleDatabaseUrl, ModuleDbError } = await import('../../../contracts/sdk/module-db.ts')
    const info = await databases.provision('x-company-fix')
    await applyModuleMigrations({
      sql: databases.sql(info),
      moduleId: 'x-company-fix',
      schema: info.name,
      migrations: [
        {
          tag: '0001_entries',
          sql: 'CREATE TABLE "entries" ("id" text PRIMARY KEY, "minutes" int NOT NULL, "big" bigint, "ok" boolean, "meta" jsonb, "at" timestamptz, "raw" bytea);',
          hash: 'h1',
        },
      ],
      log: () => {},
    })
    await databases.closePool('x-company-fix')
    expect(() => moduleDatabaseUrl({})).toThrow(/EE_MODULE_DATABASE_URL is not set/)
    // Over TCP here; on a box the URL names the socket directory (?host=/run/postgresql).
    const db = await connectModuleDb(databases.url(info))
    try {
      const at = new Date('2026-12-09T10:00:00.000Z')
      const ins = await db.query('INSERT INTO entries VALUES ($1, $2, $3, $4, $5, $6, $7)', [
        'e1',
        30,
        9007199254740993n,
        true,
        { tags: ['a'] },
        at,
        new Uint8Array([1, 2]),
      ])
      expect(ins).toMatchObject({ rowCount: 1, command: 'INSERT' })
      await db.query('INSERT INTO entries (id, minutes) VALUES ($1, $2)', ['e2', 15])
      const { rows } = await db.query('SELECT id, minutes, big, ok, meta, raw, count(*) OVER () AS n FROM entries ORDER BY id')
      expect(rows).toEqual([
        { id: 'e1', minutes: 30, big: '9007199254740993', ok: true, meta: { tags: ['a'] }, raw: Buffer.from([1, 2]), n: 2 },
        { id: 'e2', minutes: 15, big: null, ok: null, meta: null, raw: null, n: 2 },
      ])
      // A transaction rolls back as a whole.
      await expect(
        db.transaction(async (tx) => {
          await tx.query('INSERT INTO entries (id, minutes) VALUES ($1, $2)', ['e3', 1])
          await tx.query('INSERT INTO entries (id, minutes) VALUES ($1, $2)', ['e1', 1])
        }),
      ).rejects.toMatchObject({ code: '23505' })
      expect((await db.query<{ n: number }>('SELECT count(*) AS n FROM entries')).rows[0]!.n).toBe(2)
      // Nothing outside its schema.
      const denied = db.query('SELECT * FROM public.users')
      await expect(denied).rejects.toBeInstanceOf(ModuleDbError)
      await expect(denied).rejects.toMatchObject({ code: '42501' })
      // The connection stays usable after an error.
      expect((await db.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }])
    } finally {
      await db.close()
    }
    // A wrong password is refused.
    const wrong = await connectModuleDb(databases.url(info).replace(PASSWORD, 'ef'.repeat(16)))
    await expect(wrong.query('SELECT 1')).rejects.toMatchObject({ code: '28P01' })
    await wrong.close()
  })

  it('provisioning is idempotent; listing and dropping a module’s data', async () => {
    const a = await provisionModuleDb(owner, 'x-company-fix', PASSWORD)
    await provisionModuleDb(owner, 'x-company-fix', PASSWORD)
    expect(a.name).toBe(moduleDbName('x-company-fix'))
    await applyModuleMigrations({
      sql: databases.sql(a),
      moduleId: 'x-company-fix',
      schema: a.name,
      migrations: [{ tag: '0001_rows', sql: 'CREATE TABLE "rows" ("v" text);', hash: 'h1' }],
      log: () => {},
    })
    const listed = (await listModuleDbs(owner)).find((s) => s.moduleId === 'x-company-fix')
    expect(listed).toMatchObject({ schema: 'mod_x_company_fix', tables: 1 })
    expect(listed!.bytes).toBeGreaterThan(0)

    await databases.closePool('x-company-fix')
    expect(await dropModuleDb(owner, 'x-company-fix')).toEqual({ schemaDropped: true, roleDropped: true, migrations: 1 })
    expect((await owner`SELECT 1 FROM pg_namespace WHERE nspname = 'mod_x_company_fix'`).length).toBe(0)
    expect((await owner`SELECT 1 FROM pg_roles WHERE rolname = 'mod_x_company_fix'`).length).toBe(0)
    expect((await listModuleDbs(owner)).some((s) => s.moduleId === 'x-company-fix')).toBe(false)
    expect(await dropModuleDb(owner, 'x-company-fix')).toEqual({ schemaDropped: false, roleDropped: false, migrations: 0 })
  })
})
