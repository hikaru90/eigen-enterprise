import { MODULE_DATABASE_SOCKET_DIR } from '../../../contracts/module-workload'
import type { ModuleDataPort } from '$lib/kernel/module-data-tools'
import type { ModuleDatabasePort } from '$lib/kernel/module-host/types'
import { ModuleDatabases, moduleDbPassword } from './module-db'

/**
 * The app's modules' databases (plan/phase-module-tables.md): provisioned with the app's owner
 * connection (appSql, DATABASE_URL), each module role's password derived from TENANT_MASTER_KEY.
 * One per process; built on first use, so importing this touches no database.
 */
let live: ModuleDatabases | null = null

export async function liveModuleDatabases(): Promise<ModuleDatabases> {
  if (live) return live
  const [{ appSql }, { getRuntimeDatabaseUrl }, { env }] = await Promise.all([
    import('$lib/server/db'),
    import('$lib/server/db/runtime-url'),
    import('$lib/server/env/private-env'),
  ])
  live ??= new ModuleDatabases({
    owner: appSql,
    ownerUrl: getRuntimeDatabaseUrl(),
    password: (kernelId) => moduleDbPassword(kernelId, env.TENANT_MASTER_KEY),
  })
  return live
}

/**
 * A company module's database for the module host (plan/phase-module-tables.md): its schema and
 * role, its bundle's migrations run as that role, and the URL ee hands the module — over Postgres's
 * socket directory, since a module unit has no network.
 */
export function liveCompanyModuleDatabases(): ModuleDatabasePort {
  return {
    async prepare({ kernelId, migrations }) {
      const [dbs, { applyModuleMigrations }] = await Promise.all([
        liveModuleDatabases(),
        import('$lib/module-host/migrations'),
      ])
      const info = await dbs.provision(kernelId)
      try {
        await applyModuleMigrations({
          sql: dbs.sql(info),
          moduleId: kernelId,
          schema: info.name,
          migrations,
          dir: `${kernelId}/migrations`,
        })
      } finally {
        // The module connects itself; the kernel holds none of its connections between deploys.
        await dbs.closePool(kernelId)
      }
      return { url: dbs.url(info, MODULE_DATABASE_SOCKET_DIR) }
    },
    async ensure(kernelId) {
      await (await liveModuleDatabases()).provision(kernelId)
    },
  }
}

/**
 * kernel.module_data_* (plan/phase-module-tables.md T3): every module schema, and whether its
 * module is still installed — registered in this kernel, a company module the host still records
 * (kernel_modules, even switched off or failed), an official module with a recorded or a shipped
 * default version (kernel_official_modules, modules-dist/DISTRIBUTION.json), even if it failed to load.
 */
export function liveModuleDataPort(isRegistered: (kernelId: string) => boolean): ModuleDataPort {
  const installed = async (): Promise<Set<string>> => {
    const [{ appSql }, { readDistribution, defaultDistRoot }, { kernelModuleId }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/module-host/store'),
      import('../../../contracts/module-manifest'),
    ])
    const ids = new Set<string>()
    for (const r of await appSql<{ id: string }[]>`SELECT id FROM kernel_modules`) ids.add(kernelModuleId(r.id))
    for (const r of await appSql<{ id: string }[]>`SELECT id FROM kernel_official_modules`) ids.add(r.id)
    for (const id of Object.keys((await readDistribution(defaultDistRoot())) ?? {})) ids.add(id)
    return ids
  }
  return {
    async list() {
      const [schemas, ids] = await Promise.all([(await liveModuleDatabases()).list(), installed()])
      const [{ companyDb }, { keepsBooks }] = await Promise.all([import('$lib/server/db'), import('$lib/server/books/service')])
      return Promise.all(
        schemas.map(async (s) => ({ ...s, installed: ids.has(s.moduleId) || isRegistered(s.moduleId), bookkeeping: await keepsBooks(companyDb(), s.moduleId) })),
      )
    },
    remove: async (kernelId) => (await liveModuleDatabases()).drop(kernelId),
  }
}

/**
 * The connection budget at boot (db/connection-budget.ts): this process's pools, two core
 * processes, every module role (the module schemas this database has, and the official modules this release
 * ships that have none yet) at its CONNECTION LIMIT, against the server's max_connections.
 * Throws — the app does not start — when the worst case does not fit.
 */
export async function assertLiveConnectionBudget(): Promise<void> {
  const [{ appSql }, { assertConnectionBudget, coreConnectionsPerProcess }, { defaultDistRoot, readDistribution }, { moduleIdOfDbName }] =
    await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/db/connection-budget'),
      import('$lib/module-host/store'),
      import('./module-db'),
    ])
  // Roles are the cluster's; this company's modules are the mod_* schemas of this database.
  const schemas = await appSql<{ nspname: string }[]>`select nspname from pg_namespace where nspname like 'mod\\_%'`
  const ids = new Set(schemas.map((r) => moduleIdOfDbName(r.nspname)).filter((id): id is string => id !== null))
  for (const id of Object.keys((await readDistribution(defaultDistRoot())) ?? {})) ids.add(id)
  const budget = await assertConnectionBudget(
    async (name) => {
      const [row] = await appSql<{ v: string | null }[]>`select current_setting(${name}, true) as v`
      return row?.v ?? null
    },
    { corePerProcess: coreConnectionsPerProcess(), moduleRoles: ids.size },
  )
  console.info(`[db] connection budget: worst case ${budget.total} of ${budget.available} (${budget.lines.join('; ')})`)
}
