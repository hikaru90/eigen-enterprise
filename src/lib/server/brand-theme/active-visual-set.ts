import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The active visual set's tokens (phase-2d M5, V9), read by the core: the root layout re-skins
 * the whole app with them (the :root / .dark override), the installed app takes its identity from
 * them and the public pages (/s/…) tint their hero. Brand (an official module on the SDK) owns
 * writing and activating sets; the core reads this one row itself, so the re-skin needs no module.
 *
 * Where the table is: the brand module's schema mod_brand once the module host adopted it
 * (src/lib/server/module-db-adopt.ts), else (a box whose module never loaded) the company schema.
 * Read from the catalog at each call, like the vCard export (export/company/standard-live.ts), so
 * the contract step that drops the compatibility view changes nothing here. Raw SQL: the core no
 * longer has the module's table definition.
 *
 * Null = no active set = the app keeps its own style (legit state, never a fallback); a store
 * failure propagates loud.
 */
export type ActiveVisualTokens = {
  cssVars: Record<string, string>
  darkCssVars: Record<string, string> | null
}

async function requestDb(): Promise<AppDatabase> {
  // The request-scoped DB inside a request, else the pooled app handle.
  const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
  return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
}

type Row = { css_vars: Record<string, string>; dark_css_vars: Record<string, string> | null }

export async function findActiveVisualTokens(db?: AppDatabase): Promise<ActiveVisualTokens | null> {
  const database = db ?? (await requestDb())
  // Adopted yet? Read from the catalog (pg_class), not to_regclass: to_regclass needs USAGE on the schema, and a mod_<id> schema the app role cannot use yet (not adopted) made it throw.
  const [{ adopted }] = (await database.execute(
    sql`select exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'mod_brand' and c.relname = 'brand_visual_sets') as adopted`,
  )) as unknown as { adopted: boolean }[]
  const table = adopted ? sql.raw('mod_brand.brand_visual_sets') : sql.raw('public.brand_visual_sets')
  const [row] = (await database.execute(
    sql`select css_vars, dark_css_vars from ${table} where status = 'active' limit 1`,
  )) as unknown as Row[]
  return row ? { cssVars: row.css_vars, darkCssVars: row.dark_css_vars ?? null } : null
}
