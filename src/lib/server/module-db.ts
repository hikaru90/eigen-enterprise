import { createHash, createHmac } from 'node:crypto'
import postgres from 'postgres'
import { adoptLegacyTables } from './module-db-adopt'

/**
 * Every module's own tables (plan/phase-module-tables.md): one Postgres schema per module in the
 * company database, and one login role that can use only that schema.
 *
 *  - name: `mod_<kernel module id, - as _>` for the schema AND the role (`mod_contacts`,
 *    `mod_x_time_tracking` for the company module `time-tracking`, kernel id `x-time-tracking`).
 *    Module ids never hold `_`, so the name maps back to exactly one id (T1).
 *  - the role: LOGIN, nothing else (no superuser, no createdb/createrole, no inherit, no RLS bypass),
 *    a fixed CONNECTION LIMIT, search_path = its schema. It owns its schema, so its migrations run
 *    AS the role (a migration file can never reach past it, not even with RESET ROLE), and it can
 *    use no core table and no other module's schema (T2). Its only grant outside its schema: its
 *    own rows of drizzle.__ee_module_migrations (row-level security, migration 0256), so a
 *    migration and its bookkeeping row commit in one transaction.
 *  - the password is derived (HMAC of the module id under a key the caller passes, the company's
 *    TENANT_MASTER_KEY in the app), so both slots of a blue/green core, a restart and ee's copy of a
 *    company module's connection all agree without storing it anywhere new.
 *  - removing a module keeps its schema (T3); `drop` deletes it, explicitly.
 */

export const MODULE_DB_PREFIX = 'mod_'
export const MODULE_DB_POOL_MAX = 2
/**
 * Postgres LISTEN connections one official module holds per core process, outside its pool:
 * postgres.js opens a dedicated connection for `sql.listen()` that `max` does not count
 * (Messages' ee_messages, Calls' ee_calls_chat).
 */
export const MODULE_DB_LISTEN_CONNECTIONS = 1
/**
 * Connections one module's role may hold at once (incidents 2026-12-03 and 2026-12-07: nothing may
 * use up the company's database). Per core process a module holds its pool (MODULE_DB_POOL_MAX)
 * plus its LISTEN connection; two processes must fit — both slots during a blue/green switch (and
 * the e2e harness's two shards, whose databases share the cluster's roles). 4 left no room for the
 * LISTEN connections: the second process got "too many connections for role mod_messages".
 */
export const MODULE_DB_CONNECTION_LIMIT = 2 * (MODULE_DB_POOL_MAX + MODULE_DB_LISTEN_CONNECTIONS)

const KERNEL_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const NAME = /^mod_[a-z][a-z0-9]*(_[a-z0-9]+)*$/
const PASSWORD = /^[0-9a-f]{32,128}$/

/** The schema and role name of a module, from its kernel id. */
export function moduleDbName(kernelId: string): string {
  if (!KERNEL_ID.test(kernelId) || kernelId.length > 40)
    throw new Error(`"${kernelId}" is not a module id, so it has no module schema`)
  return `${MODULE_DB_PREFIX}${kernelId.replaceAll('-', '_')}`
}

/** The kernel module id a `mod_*` name belongs to, or null when the name is not a module schema. */
export function moduleIdOfDbName(name: string): string | null {
  if (!NAME.test(name)) return null
  return name.slice(MODULE_DB_PREFIX.length).replaceAll('_', '-')
}

/** The module role's password: HMAC-SHA256 of the id under the key (hex). Fails loud without a key. */
export function moduleDbPassword(kernelId: string, key: string | undefined): string {
  const k = key?.trim()
  if (!k)
    throw new Error(
      `module ${kernelId} cannot get its database login: TENANT_MASTER_KEY is not set on this server`,
    )
  const master = createHash('sha256').update(k, 'utf8').digest()
  return createHmac('sha256', master).update(`module-db:${moduleDbName(kernelId)}`).digest('hex')
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`
/** One lock for every role/schema change, so two provisions (two slots, two deploys) never race. */
const LOCK = `SELECT pg_advisory_xact_lock(hashtext('ee-module-db'))`

export type ModuleDbInfo = {
  moduleId: string
  /** The schema and the role. */
  name: string
  /** The company database it lives in. */
  database: string
}

/**
 * Creates the module's role and schema, or brings them back to exactly this shape (the password,
 * the limit, the grants, its bookkeeping policy), and adopts the module's legacy company-schema
 * tables (module-db-adopt.ts). Idempotent; runs with the owner connection.
 */
export async function provisionModuleDb(
  owner: postgres.Sql,
  kernelId: string,
  password: string,
): Promise<ModuleDbInfo> {
  const name = moduleDbName(kernelId)
  if (!PASSWORD.test(password))
    throw new Error(`module ${kernelId}: a module database password is 32–128 hex characters`)
  const attrs = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT ${MODULE_DB_CONNECTION_LIMIT} PASSWORD ${literal(password)}`
  let database = ''
  await owner.begin(async (tx) => {
    await tx.unsafe(LOCK)
    const [db] = await tx<{ name: string }[]>`SELECT current_database() AS name`
    database = db!.name
    const [role] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${name}`
    await tx.unsafe(role ? `ALTER ROLE ${ident(name)} ${attrs}` : `CREATE ROLE ${ident(name)} ${attrs}`)
    await tx.unsafe(`ALTER ROLE ${ident(name)} SET search_path = ${ident(name)}`)
    await tx.unsafe(`GRANT CONNECT ON DATABASE ${ident(database)} TO ${ident(name)}`)
    await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS ${ident(name)} AUTHORIZATION ${ident(name)}`)
    await tx.unsafe(`ALTER SCHEMA ${ident(name)} OWNER TO ${ident(name)}`)
    await tx.unsafe(`COMMENT ON SCHEMA ${ident(name)} IS ${literal(`eigenEnterprise module ${kernelId}`)}`)
    // Its own migration bookkeeping rows, nothing else of drizzle.* (RLS: migration 0256).
    await tx.unsafe(`GRANT USAGE ON SCHEMA drizzle TO ${ident(name)}`)
    await tx.unsafe(`GRANT SELECT, INSERT ON drizzle.__ee_module_migrations TO ${ident(name)}`)
    await tx.unsafe(`DROP POLICY IF EXISTS ${ident(name)} ON drizzle.__ee_module_migrations`)
    await tx.unsafe(
      `CREATE POLICY ${ident(name)} ON drizzle.__ee_module_migrations FOR ALL TO ${ident(name)} USING (module_id = ${literal(kernelId)}) WITH CHECK (module_id = ${literal(kernelId)})`,
    )
    // Tables a core migration made for this module before module schemas existed move into its
    // schema now, once, before its own migrations run (module-db-adopt.ts). Same transaction: a
    // failed adoption leaves nothing half-moved, and the provision (so the module's load) fails loud.
    const adopted = await adoptLegacyTables(tx, kernelId, name)
    for (const a of adopted)
      if (a.outcome === 'adopted') console.info(`[modules] ${kernelId}: adopted table ${a.table} into ${name} (data kept, compatibility view left in the company schema)`)
  })
  return { moduleId: kernelId, name, database }
}

export type ModuleDbSchema = {
  moduleId: string
  schema: string
  tables: number
  /** Bytes on disk of its tables, indexes and toast. */
  bytes: number
}

/** Every `mod_*` schema in the company database, with its size. */
export async function listModuleDbs(owner: postgres.Sql): Promise<ModuleDbSchema[]> {
  const rows = await owner<{ schema: string; tables: number; bytes: string | number }[]>`
    SELECT n.nspname AS schema,
           count(c.oid) FILTER (WHERE c.relkind IN ('r', 'p'))::int AS tables,
           coalesce(sum(pg_total_relation_size(c.oid)) FILTER (WHERE c.relkind IN ('r', 'p', 'm')), 0)::bigint AS bytes
      FROM pg_namespace n
      LEFT JOIN pg_class c ON c.relnamespace = n.oid
     WHERE n.nspname LIKE 'mod\\_%'
     GROUP BY n.nspname
     ORDER BY n.nspname
  `
  const out: ModuleDbSchema[] = []
  for (const r of rows) {
    const moduleId = moduleIdOfDbName(r.schema)
    if (moduleId) out.push({ moduleId, schema: r.schema, tables: r.tables, bytes: Number(r.bytes) })
  }
  return out
}

/**
 * Deletes a module's data for good: its schema with every table, its migration bookkeeping, its
 * policy and its role (its open connections are ended first). The caller decides whether that is
 * allowed (kernel.module_data_delete refuses for an installed module).
 */
export async function dropModuleDb(
  owner: postgres.Sql,
  kernelId: string,
): Promise<{ schemaDropped: boolean; roleDropped: boolean; migrations: number }> {
  const name = moduleDbName(kernelId)
  let result = { schemaDropped: false, roleDropped: false, migrations: 0 }
  await owner.begin(async (tx) => {
    await tx.unsafe(LOCK)
    const [schema] = await tx`SELECT 1 FROM pg_namespace WHERE nspname = ${name}`
    const [role] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${name}`
    if (role) {
      await tx.unsafe(`ALTER ROLE ${ident(name)} NOLOGIN`)
      await tx`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ${name}`
    }
    if (schema) await tx.unsafe(`DROP SCHEMA ${ident(name)} CASCADE`)
    const deleted = await tx`DELETE FROM drizzle.__ee_module_migrations WHERE module_id = ${kernelId}`
    await tx.unsafe(`DROP POLICY IF EXISTS ${ident(name)} ON drizzle.__ee_module_migrations`)
    if (role) {
      await tx.unsafe(`DROP OWNED BY ${ident(name)}`)
      await tx.unsafe(`DROP ROLE ${ident(name)}`)
    }
    result = { schemaDropped: Boolean(schema), roleDropped: Boolean(role), migrations: deleted.count }
  })
  return result
}

/**
 * The module role's connection string on the owner's server and database: the owner URL with the
 * module's user and password, or — for a company module, whose unit has no network (only unix
 * sockets) — the Postgres socket directory as host (libpq's `?host=/run/postgresql`).
 */
export function moduleDbUrl(input: {
  ownerUrl: string
  name: string
  password: string
  database: string
  socketDir?: string
}): string {
  const u = new URL(input.ownerUrl)
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:')
    throw new Error(`the database URL is not a postgres:// URL, so no module connection can be made from it`)
  u.username = encodeURIComponent(input.name)
  u.password = encodeURIComponent(input.password)
  u.pathname = `/${encodeURIComponent(input.database)}`
  if (input.socketDir) {
    u.hostname = 'localhost'
    u.port = ''
    u.search = ''
    u.searchParams.set('host', input.socketDir)
  }
  return u.toString()
}

/**
 * The modules' databases of one app: provisions with the owner connection and keeps one small pool
 * per module role (its MODULE_DB_POOL_MAX), opened lazily by postgres.js on the first query.
 */
export class ModuleDatabases {
  private readonly pools = new Map<string, postgres.Sql>()

  constructor(
    private readonly deps: {
      owner: postgres.Sql
      ownerUrl: string
      /** The module role's password (moduleDbPassword with the app's key). */
      password: (kernelId: string) => string
    },
  ) {}

  provision(kernelId: string): Promise<ModuleDbInfo> {
    return provisionModuleDb(this.deps.owner, kernelId, this.deps.password(kernelId))
  }

  /** The URL a module process gets (a company module: over the socket directory). */
  url(info: ModuleDbInfo, socketDir?: string): string {
    return moduleDbUrl({
      ownerUrl: this.deps.ownerUrl,
      name: info.name,
      password: this.deps.password(info.moduleId),
      database: info.database,
      socketDir,
    })
  }

  /** The module role's pool in this process (provision first). */
  sql(info: ModuleDbInfo): postgres.Sql {
    let pool = this.pools.get(info.moduleId)
    if (!pool) {
      pool = postgres(this.url(info), {
        max: MODULE_DB_POOL_MAX,
        idle_timeout: 30,
        prepare: false,
        onnotice: () => {},
      })
      this.pools.set(info.moduleId, pool)
    }
    return pool
  }

  list(): Promise<ModuleDbSchema[]> {
    return listModuleDbs(this.deps.owner)
  }

  async drop(kernelId: string): Promise<Awaited<ReturnType<typeof dropModuleDb>>> {
    await this.closePool(kernelId)
    return dropModuleDb(this.deps.owner, kernelId)
  }

  async closePool(kernelId: string): Promise<void> {
    const pool = this.pools.get(kernelId)
    this.pools.delete(kernelId)
    await pool?.end({ timeout: 5 })
  }

  async close(): Promise<void> {
    await Promise.all([...this.pools.keys()].map((id) => this.closePool(id)))
  }
}
