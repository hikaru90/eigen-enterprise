import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runToFile } from './snapshot.ts'

/**
 * Module roles across a restore (plan/phase-module-tables.md §5). Every module has a Postgres
 * schema and a login role, both `mod_<id>` (src/lib/server/module-db.ts); the role owns its
 * schema and tables, and policies and grants name it. Roles live in the cluster, not in the
 * database, so a `pg_dump` of the company database does not hold them, and on a fresh server
 * `pg_restore --exit-on-error` stops at the first `ALTER … OWNER TO mod_*`.
 *
 * So before the restore, ee reads which `mod_*` roles the dump names (its table of contents,
 * `pg_restore --list`) and creates each missing one bare: NOLOGIN, no password, no rights. The
 * restore then gives it back its schema, tables, grants and policies. Login, password (derived
 * from TENANT_MASTER_KEY), connection limit and search_path are the kernel's: it provisions an
 * official module's role every time it loads it, and a company module's at deploy and, for one ee
 * still runs, at the os start (ModuleDatabasePort.ensure). ee never derives the password itself.
 */

/** A module schema/role name, as src/lib/server/module-db.ts makes it. */
export const MODULE_ROLE = /^mod_[a-z][a-z0-9]*(_[a-z0-9]+)*$/

// `<dump id>; <catalog oid> <oid> <TYPE…> <namespace> <name…> <owner>` (pg_restore --list).
const ENTRY = /^\d+; \d+ \d+ (.+)$/
const SCHEMA = /^SCHEMA - (\S+) (\S+)$/

/** The module roles a dump's table of contents names: owners of entries, and module schemas. */
export function moduleRolesInToc(toc: string): string[] {
  const roles = new Set<string>()
  for (const line of toc.split('\n')) {
    const entry = ENTRY.exec(line.trimEnd())
    if (!entry) continue
    const rest = entry[1]!
    const owner = rest.slice(rest.lastIndexOf(' ') + 1)
    if (MODULE_ROLE.test(owner)) roles.add(owner)
    const schema = SCHEMA.exec(rest)
    if (schema && MODULE_ROLE.test(schema[1]!)) roles.add(schema[1]!)
  }
  return [...roles].sort()
}

/** One statement that creates each role that does not exist yet, bare (NOLOGIN, nothing else). */
export function createMissingModuleRolesSql(roles: string[]): string {
  const blocks = roles.map((r) => {
    if (!MODULE_ROLE.test(r)) throw new Error(`"${r}" is not a module role name`)
    return `IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE "${r}" NOLOGIN; END IF;`
  })
  return `DO $ee$ BEGIN ${blocks.join(' ')} END $ee$;`
}

/**
 * Before `pg_restore` of `dump`: list its module roles and create the missing ones. `pgRestore` and
 * `psql` are the argv prefixes to run them (on a box: as the postgres user; psql connected to the
 * maintenance database, ON_ERROR_STOP). Returns the roles the dump names.
 */
export async function ensureModuleRolesForDump(o: {
  dump: string
  /** Scratch dir for the table of contents and psql's output. */
  work: string
  pgRestore: string[]
  psql: string[]
}): Promise<string[]> {
  const tocFile = join(o.work, 'db.toc')
  await runToFile([...o.pgRestore, '--list'], tocFile, { stdinFile: o.dump })
  const roles = moduleRolesInToc(await readFile(tocFile, 'utf8'))
  if (roles.length === 0) return roles
  await runToFile([...o.psql, '-c', createMissingModuleRolesSql(roles)], join(o.work, 'module-roles.log'))
  return roles
}
