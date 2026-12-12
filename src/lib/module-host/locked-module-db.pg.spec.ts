import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyModuleMigrations, readModuleMigrations } from '$lib/module-host/migrations'
import { dropModuleDb, ModuleDatabases, type ModuleDbInfo } from '$lib/server/module-db'
import { lockedBundleDir, readModulesLock } from '../../../scripts/modules-lock-file.mjs'

/**
 * A locked module's database on the test DB (:5433), the way the kernel gives it one: its own schema
 * and role (module-db provision), then the migrations its verified bundle ships, run as that role
 * (src/lib/module-host/migrations.ts). search-console (hikaru90/ee-mod-search-console, pinned in
 * modules.lock.json) is the locked module with migrations. Needs DATABASE_URL. Its store's own
 * contract (store-contract.ts) is specced in its repo.
 */

const url = process.env.DATABASE_URL?.trim()
const MODULE_ID = 'search-console'
const entry = readModulesLock().find((e: { id: string }) => e.id === MODULE_ID)!
const PASSWORD = 'ab'.repeat(16)

describe.skipIf(!url)('a locked bundle’s migrations (search-console, Postgres, module role)', () => {
  let owner: postgres.Sql
  let databases: ModuleDatabases
  let info: ModuleDbInfo
  let sql: postgres.Sql
  let applied: string[]
  let moduleJson: { migrations: string[] }

  beforeAll(async () => {
    const dir = lockedBundleDir(entry)
    moduleJson = JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8'))
    owner = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    await dropModuleDb(owner, MODULE_ID)
    databases = new ModuleDatabases({ owner, ownerUrl: url!, password: () => PASSWORD })
    info = await databases.provision(MODULE_ID)
    sql = databases.sql(info)
    applied = await applyModuleMigrations({
      sql,
      moduleId: MODULE_ID,
      schema: info.name,
      migrations: await readModuleMigrations(dir, moduleJson.migrations),
      dir: join(dir, 'migrations'),
      log: () => {},
    })
  })
  afterAll(async () => {
    await databases?.close()
    if (owner) {
      await dropModuleDb(owner, MODULE_ID)
      await owner.end()
    }
  })

  it('applies every migration module.json lists, in order', () => {
    expect(moduleJson.migrations.length).toBeGreaterThan(0)
    expect(applied).toEqual(moduleJson.migrations)
  })

  it('runs as the module role inside its own schema, which holds the module’s tables', async () => {
    const [who] = await sql`SELECT current_user AS u, current_schema() AS s`
    expect(who).toEqual({ u: 'mod_search_console', s: 'mod_search_console' })
    const tables = await owner`SELECT table_name FROM information_schema.tables WHERE table_schema = 'mod_search_console' ORDER BY table_name`
    expect(tables.map((r) => r.table_name)).toEqual(['bing_connection', 'daily_page', 'daily_query', 'page', 'property'])
  })

  it('a second run applies nothing', async () => {
    const again = await applyModuleMigrations({
      sql,
      moduleId: MODULE_ID,
      schema: info.name,
      migrations: await readModuleMigrations(lockedBundleDir(entry), moduleJson.migrations),
      dir: join(lockedBundleDir(entry), 'migrations'),
      log: () => {},
    })
    expect(again).toEqual([])
  })
})
