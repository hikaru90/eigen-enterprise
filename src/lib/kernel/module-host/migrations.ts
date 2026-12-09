import { createHash } from 'node:crypto'
import { readBundle } from '../../../../contracts/module-bundle'
import { KernelError } from '../errors'

/**
 * A company module's own migrations (plan/phase-module-tables.md), read from its receipted bundle:
 * `migrations/NNNN_name.sql`, run in name order by the kernel on every deploy, as the module's own
 * role into its own schema mod_x_<id> (src/lib/server/module-db.ts, module-host/migrations.ts),
 * under the same add-only lint as drizzle/. Any other file under migrations/ that ends in .sql is
 * refused, so a typo never silently skips a migration.
 */

export const MODULE_MIGRATIONS_DIR = 'migrations'
const FILE = /^migrations\/(\d{4}_[a-z0-9_]+)\.sql$/

export type BundleMigration = { tag: string; sql: string; hash: string }

export function bundleMigrations(moduleId: string, bytes: Uint8Array): BundleMigration[] {
  const out: BundleMigration[] = []
  for (const entry of readBundle(bytes).entries) {
    if (entry.type !== 'file' || !entry.path.startsWith(`${MODULE_MIGRATIONS_DIR}/`) || !entry.path.endsWith('.sql')) continue
    const m = FILE.exec(entry.path)
    if (!m)
      throw new KernelError(
        'invalid_input',
        `module ${moduleId}: ${entry.path} is not a migration name; migrations are migrations/NNNN_name.sql (four digits, lower-case letters, digits and _)`,
        { module: moduleId, path: entry.path },
      )
    const sql = Buffer.from(entry.content).toString('utf8')
    out.push({ tag: m[1]!, sql, hash: createHash('sha256').update(sql).digest('hex') })
  }
  return out.sort((a, b) => a.tag.localeCompare(b.tag))
}
