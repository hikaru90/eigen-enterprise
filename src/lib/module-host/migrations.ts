import type postgres from 'postgres'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OFFICIAL_MODULE_MIGRATIONS_DIR } from '../../../contracts/official-module'
import { migrationMarker, planMigration } from '../../../scripts/check-migrations.mjs'

/**
 * An official module's own migrations (plan/phase-module-releases.md §9), run with the app's
 * owner connection on the one database, the way scripts/migrate.mjs runs drizzle/: each file in
 * its own transaction together with its bookkeeping row in drizzle.__ee_module_migrations
 * (module_id, tag, hash); a `-- ee:no-transaction` file statement by statement, then its row.
 * A recorded tag whose file changed is refused: a released migration is never edited.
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
  sql: postgres.Sql
  moduleId: string
  migrations: ModuleMigration[]
  log?: (line: string) => void
}): Promise<string[]> {
  const { sql, moduleId, migrations } = input
  const log = input.log ?? console.info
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
