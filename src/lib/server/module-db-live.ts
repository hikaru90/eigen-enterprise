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
