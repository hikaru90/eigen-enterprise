import { MODULE_DATABASE_SOCKET_DIR } from '../../../contracts/module-workload'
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
  }
}
