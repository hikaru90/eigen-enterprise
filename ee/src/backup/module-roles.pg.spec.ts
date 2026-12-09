import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureModuleRolesForDump } from './module-roles.ts'
import { runToFile } from './snapshot.ts'

/**
 * plan/phase-module-tables.md §5: a backup restored onto a server whose cluster has no module
 * roles. On the compose test database (DATABASE_URL, `npm run db:up`; skipped without it): a
 * company database with a module schema owned by its role, policies and grants naming it, is
 * dumped like box.ts does; the database and the role are dropped (a fresh cluster); the restore
 * runs like box.ts (`pg_restore --create --exit-on-error`), and the module role, given its login
 * back the way the kernel's provision does, uses its tables. pg_dump/pg_restore run inside the
 * test database's container, so their version is the server's (a box runs the cluster's own binaries).
 */

const url = process.env.DATABASE_URL?.trim()
const id = `${process.pid}${Date.now() % 100000}`
const DB = `ee_restore_${id}`
const ROLE = `mod_restorefix${id}`
const PASSWORD = 'ab'.repeat(16)
/** docker-compose.yaml's `container_name` for the test database. */
const CONTAINER = 'eigen-enterprise-db'
const user = () => decodeURIComponent(new URL(url!).username)
const tool = (name: string) => ['docker', 'exec', '-i', CONTAINER, name, '-U', user()]
const pgRestore = () => tool('pg_restore')
const psqlInBox = () => [...tool('psql'), '-d', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1']

const at = (db: string) => {
  const u = new URL(url!)
  u.pathname = `/${db}`
  return u.toString()
}
const psql = (db: string, sql: string, as?: { user: string; password: string }) => {
  let target = at(db)
  if (as) {
    const u = new URL(target)
    u.username = as.user
    u.password = as.password
    target = u.toString()
  }
  return execFileSync('psql', [target, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}
const restore = (dump: string, work: string) =>
  runToFile([...pgRestore(), '--create', '--exit-on-error', '--dbname=postgres'], join(work, 'pg_restore.log'), { stdinFile: dump })

/** Drop the company database and the module role: the cluster of a fresh server. */
const freshCluster = () => {
  psql('postgres', `DROP DATABASE IF EXISTS "${DB}" WITH (FORCE)`)
  psql('postgres', `DROP ROLE IF EXISTS "${ROLE}"`)
}

describe.skipIf(!url)('restoring module tables onto a server without the module roles (pg)', () => {
  let work: string
  let dump: string

  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), 'ee-module-roles-'))
    dump = join(work, 'db.dump')
    freshCluster()
    psql('postgres', `CREATE DATABASE "${DB}"`)
    // What provisionModuleDb + a module migration leave behind.
    psql('postgres', `CREATE ROLE "${ROLE}" LOGIN NOINHERIT CONNECTION LIMIT 4 PASSWORD '${PASSWORD}'`)
    for (const sql of [
      `GRANT CONNECT ON DATABASE "${DB}" TO "${ROLE}"`,
      `CREATE SCHEMA "${ROLE}" AUTHORIZATION "${ROLE}"`,
      `CREATE SCHEMA drizzle`,
      `CREATE TABLE drizzle.__ee_module_migrations (module_id text NOT NULL, tag text NOT NULL)`,
      `ALTER TABLE drizzle.__ee_module_migrations ENABLE ROW LEVEL SECURITY`,
      `GRANT USAGE ON SCHEMA drizzle TO "${ROLE}"`,
      `GRANT SELECT, INSERT ON drizzle.__ee_module_migrations TO "${ROLE}"`,
      `CREATE POLICY "${ROLE}" ON drizzle.__ee_module_migrations FOR ALL TO "${ROLE}" USING (module_id = 'restorefix') WITH CHECK (module_id = 'restorefix')`,
    ])
      psql(DB, sql)
    const as = { user: ROLE, password: PASSWORD }
    psql(DB, `CREATE TABLE "${ROLE}".entries (id int PRIMARY KEY, note text); INSERT INTO "${ROLE}".entries VALUES (1, 'before')`, as)
    psql(DB, `INSERT INTO drizzle.__ee_module_migrations VALUES ('restorefix', '0001_entries')`, as)
    execFileSync('sh', ['-c', '"$@" > "$0"', dump, ...tool('pg_dump'), '--format=custom', DB])
  })

  afterAll(() => {
    if (!url) return
    freshCluster()
    rmSync(work, { recursive: true, force: true })
  })

  it('without the role the restore stops (the bug this fixes)', async () => {
    freshCluster()
    await expect(restore(dump, work)).rejects.toThrow(new RegExp(`role "${ROLE}" does not exist`))
  })

  it('with the roles created first it restores, and the module role uses its tables again', async () => {
    freshCluster()
    expect(await ensureModuleRolesForDump({ dump, work, pgRestore: pgRestore(), psql: psqlInBox() })).toEqual([ROLE])
    // Bare: no login until the kernel provisions it.
    expect(psql('postgres', `SELECT rolcanlogin FROM pg_roles WHERE rolname = '${ROLE}'`)).toBe('f')
    // Running it again (a retried restore) changes nothing.
    await ensureModuleRolesForDump({ dump, work, pgRestore: pgRestore(), psql: psqlInBox() })

    await restore(dump, work)
    expect(psql(DB, `SELECT tableowner FROM pg_tables WHERE schemaname = '${ROLE}' AND tablename = 'entries'`)).toBe(ROLE)
    expect(psql(DB, `SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = '${ROLE}'`)).toBe(ROLE)

    // The kernel's provision (src/lib/server/module-db.ts) gives back login, password and limit.
    psql(DB, `ALTER ROLE "${ROLE}" LOGIN NOINHERIT CONNECTION LIMIT 4 PASSWORD '${PASSWORD}'`)
    const as = { user: ROLE, password: PASSWORD }
    psql(DB, `INSERT INTO "${ROLE}".entries VALUES (2, 'after')`, as)
    expect(psql(DB, `SELECT string_agg(note, ',' ORDER BY id) FROM "${ROLE}".entries`, as)).toBe('before,after')
    // Its grants and its bookkeeping policy came back with it.
    expect(psql(DB, `SELECT string_agg(tag, ',') FROM drizzle.__ee_module_migrations`, as)).toBe('0001_entries')
  })
})
