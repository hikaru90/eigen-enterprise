import type postgres from 'postgres'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OFFICIAL_MODULE_MIGRATIONS_DIR } from '../../../contracts/official-module'
import { lintMigrations, migrationMarker, planMigration } from '../../../scripts/check-migrations.mjs'

/**
 * A module's own migrations (plan/phase-module-releases.md §9, plan/phase-module-tables.md), the
 * way scripts/migrate.mjs runs drizzle/, but over the MODULE ROLE's connection into its own schema
 * mod_<id> (src/lib/server/module-db.ts): a migration can create, change and drop only what is in
 * that schema, never a core table or another module's. Each file runs in its own transaction
 * (search_path = the schema) together with its bookkeeping row in drizzle.__ee_module_migrations
 * (module_id, tag, hash; the role sees and writes only its own rows); a `-- ee:no-transaction` file
 * statement by statement, then its row. Official and company modules alike.
 *
 * Before anything runs, every file passes the expand/contract lint of drizzle/ (add-only; a
 * contract change only in a `-- ee:contract` file), so the previous version of the module always
 * runs on the newer tables. A recorded tag whose file changed is refused: a released migration is
 * never edited.
 */

export type ModuleMigration = { tag: string; sql: string; hash: string }

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

/** The bundle's migrations, in module.json order, read from `<dir>/migrations/<tag>.sql`. */
export async function readModuleMigrations(dir: string, tags: readonly string[]): Promise<ModuleMigration[]> {
  const out: ModuleMigration[] = []
  for (const tag of tags) {
    const path = join(dir, OFFICIAL_MODULE_MIGRATIONS_DIR, `${tag}.sql`)
    let sql: string
    try {
      sql = await readFile(path, 'utf8')
    } catch (err) {
      throw new Error(`module.json lists migration ${tag}, but ${path} cannot be read: ${(err as Error).message}`, { cause: err })
    }
    out.push({ tag, sql, hash: sha256(sql) })
  }
  return out
}

/** True when the migration's first line is `-- ee:contract` (it may drop, rename, tighten). */
export function isContractMigration(sql: string): boolean {
  return migrationMarker(sql) === 'contract'
}

/**
 * Applies the module's pending migrations; returns the tags it applied. Every pending file is
 * planned before the first one runs, so a malformed file is refused before the database changes.
 */
export async function applyModuleMigrations(input: {
  /** The module role's connection (never the owner's). */
  sql: postgres.Sql
  /** The kernel module id (the bookkeeping's module_id). */
  moduleId: string
  /** The module's schema, mod_<id>. */
  schema: string
  migrations: ModuleMigration[]
  /** Where the files live, for the lint's messages (`modules/<id>/migrations`). */
  dir?: string
  log?: (line: string) => void
}): Promise<string[]> {
  const { sql, moduleId, migrations, schema } = input
  const log = input.log ?? console.info
  if (!/^mod_[a-z0-9_]+$/.test(schema)) throw new Error(`module ${moduleId}: "${schema}" is not a module schema`)
  const findings = lintMigrations({
    entries: migrations.map((m) => ({ tag: m.tag, sql: m.sql })),
    baselined: new Set(),
    dir: input.dir ?? `${moduleId}/migrations`,
  })
  if (findings.length > 0)
    throw new Error(
      `module ${moduleId}: its migrations break the add-only rule, so none was run:\n${findings.map((f) => f.message).join('\n')}`,
    )
  const recorded = new Map(
    (await sql<{ tag: string; hash: string }[]>`
      SELECT tag, hash FROM drizzle.__ee_module_migrations WHERE module_id = ${moduleId}
    `).map((r) => [r.tag, r.hash]),
  )
  const pending: { m: ModuleMigration; plan: { mode: string; statements: string[] } }[] = []
  for (const m of migrations) {
    const had = recorded.get(m.tag)
    if (had !== undefined) {
      if (had !== m.hash)
        throw new Error(
          `module ${moduleId}: migration ${m.tag} was already applied with other contents (recorded hash ${had.slice(0, 12)}…, this bundle ${m.hash.slice(0, 12)}…); a released migration must never change — ship a new migration instead`,
        )
      continue
    }
    pending.push({ m, plan: planMigration(m.sql, `${moduleId}/${m.tag}`) })
  }

  const applied: string[] = []
  for (const { m, plan } of pending) {
    log(`[modules] ${moduleId}: applying migration ${m.tag}${plan.mode === 'no-transaction' ? ' (no transaction)' : ''}`)
    const record = (q: postgres.Sql | postgres.TransactionSql) => q`
      INSERT INTO drizzle.__ee_module_migrations (module_id, tag, hash, created_at)
      VALUES (${moduleId}, ${m.tag}, ${m.hash}, ${Date.now()})
    `
    if (plan.mode === 'transaction') {
      try {
        await sql.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL search_path TO "${schema}"`)
          for (const stmt of plan.statements) await tx.unsafe(stmt)
          await record(tx)
        })
      } catch (err) {
        throw new Error(
          `module ${moduleId}: migration ${m.tag} failed and was rolled back (nothing of it is applied); later migrations were not run: ${(err as Error).message}`,
          { cause: err },
        )
      }
    } else {
      for (const [i, stmt] of plan.statements.entries()) {
        try {
          await sql.unsafe(stmt)
        } catch (err) {
          throw new Error(
            `module ${moduleId}: migration ${m.tag} (-- ee:no-transaction) failed at statement ${i + 1} of ${plan.statements.length}; statements before it stay applied and the file is not recorded, so it runs again from the top next time: ${(err as Error).message}`,
            { cause: err },
          )
        }
      }
      await record(sql)
    }
    applied.push(m.tag)
  }
  return applied
}
