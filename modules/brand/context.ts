import type { OfficialModuleContext } from 'eigen-sdk/official'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { drizzle } from 'drizzle-orm/postgres-js'
import * as schema from './schema'

/**
 * The context the core's module host gave this module (official.ts binds it when the host asks for
 * the tools, before any request). Route files get a request event, not a context, so the pages and
 * endpoints read it here; the module's own bundle shares this one binding. Unbound = loud failure,
 * never a stand-in (a page served before the module loaded, or a spec that wires no context).
 */
let bound: OfficialModuleContext | null = null

export function bindBrandContext(ctx: OfficialModuleContext): void {
  bound = ctx
}

export function brandContext(): OfficialModuleContext {
  if (!bound) throw new Error('brand: the module context is not bound (the core’s module host binds it when it loads the module)')
  return bound
}

/** Brand's tables (schema.ts) on the module's own connection: mod_brand, no RLS. */
export type BrandDb = PostgresJsDatabase<typeof schema>

/** A database, or a function that opens one when a query runs (so wiring a store opens no connection). */
export type DbHandle = BrandDb | (() => BrandDb | Promise<BrandDb>)

/** The module's own connection, opened where the query runs (throws without a database: the CLI, specs). */
export function brandDb(ctx: OfficialModuleContext = brandContext()): BrandDb {
  return drizzle(ctx.data.db(), { schema })
}
