import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import type { ModuleDbInfo } from '$lib/server/module-db'
import { applyModuleMigrations, readModuleMigrations } from '$lib/module-host/migrations'
import { lockedBundleDir, readModulesLock } from '../../../../scripts/modules-lock-file.mjs'

/**
 * The module databases of the co-worker specs, as the loader gives them (the module's schema and role
 * provisioned, its bundle's own migrations applied), with two differences:
 * - connected as the test database's owner inside the module's schema (search_path), not as the
 *   module's role: a module role has CONNECTION LIMIT 6, which spec files in parallel workers exceed;
 * - set up by one spec process at a time (an advisory lock): on a fresh test database every worker
 *   would create the same tables at once.
 */
export async function specModuleDatabases(url: string) {
  const { liveModuleDatabases } = await import('$lib/server/module-db-live')
  const live = await liveModuleDatabases()
  const pools = new Map<string, postgres.Sql>()
  const databases = {
    provision: (id: string) => live.provision(id),
    sql: (info: { name: string }): postgres.Sql => {
      let pool = pools.get(info.name)
      if (!pool) {
        pool = postgres(url, { max: 2, idle_timeout: 5, prepare: false, onnotice: () => {}, connection: { search_path: info.name } })
        pools.set(info.name, pool)
      }
      return pool
    },
  }
  /** Runs `work` (provisioning and migrations) while no other spec process does. */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    const lock = postgres(url, { max: 1, prepare: false, onnotice: () => {} })
    // Provisioning says NOTICE "schema … already exists" once per module (the app pool prints notices): not news here.
    const log = console.log
    console.log = (...a: unknown[]) => {
      if ((a[0] as { code?: string } | undefined)?.code !== '42P06') log(...a)
    }
    try {
      await lock`select pg_advisory_lock(hashtext('ee-spec-module-databases'))`
      return await work()
    } finally {
      console.log = log
      // Ending the session frees the lock.
      await lock.end()
    }
  }
  /** One locked module's database, provisioned and migrated from its bundle (call it inside `alone`). */
  const ready = async (id: string): Promise<ModuleDbInfo> => {
    const entry = readModulesLock().find((e: { id: string }) => e.id === id)
    if (!entry) throw new Error(`spec-module-databases: modules.lock.json pins no ${id} bundle`)
    const dir = lockedBundleDir(entry)
    const declared = (JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) as { migrations?: string[] }).migrations ?? []
    const info = await databases.provision(id)
    await applyModuleMigrations({ sql: databases.sql(info), moduleId: id, schema: info.name, migrations: await readModuleMigrations(dir, declared), log: () => {} })
    return info
  }
  /** Closes the pools; a module that queries later opens its own again. */
  const closePools = async () => {
    const open = [...pools.values()]
    pools.clear()
    await Promise.all(open.map((p) => p.end()))
  }
  return { databases, alone, ready, closePools }
}
