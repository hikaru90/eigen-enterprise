import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { coworkersContext } from '../context'
import * as schema from '../schema'

/** The co-workers' own tables (../schema.ts) in mod_coworkers, on the module's own connection (ctx.data.db()). */
export type CoworkersDb = PostgresJsDatabase<typeof schema>

let cached: { sql: unknown; db: CoworkersDb } | null = null

/** The module's connection as drizzle (company-level tables, no RLS: never a member's session). */
export function coworkersDb(): CoworkersDb {
  const sql = coworkersContext().data.db()
  if (cached?.sql !== sql) cached = { sql, db: drizzle(sql, { schema }) }
  return cached.db
}
