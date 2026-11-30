import { eq } from 'drizzle-orm'
import { brandVisualSets } from '$lib/server/db/brand.schema'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The active visual set's tokens (phase-2d M5, V9), read by the core: the root layout re-skins
 * the whole app with them (the :root / .dark override), the installed app takes its identity from
 * them and the public pages (/s/…) tint their hero. Brand (an official module) owns writing and
 * activating sets; the table stays in the core's schema, so this one read needs no module.
 *
 * Null = no active set = the app keeps its own style (legit state, never a fallback); a store
 * failure propagates loud.
 */
export type ActiveVisualTokens = {
  cssVars: Record<string, string>
  darkCssVars: Record<string, string> | null
}

async function requestDb(): Promise<AppDatabase> {
  // The request-scoped DB inside a request, else the pooled app handle (the brand store's idiom).
  const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
  return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
}

export async function findActiveVisualTokens(db?: AppDatabase): Promise<ActiveVisualTokens | null> {
  const database = db ?? (await requestDb())
  const [row] = await database
    .select({ cssVars: brandVisualSets.cssVars, darkCssVars: brandVisualSets.darkCssVars })
    .from(brandVisualSets)
    .where(eq(brandVisualSets.status, 'active'))
    .limit(1)
  return row ? { cssVars: row.cssVars, darkCssVars: row.darkCssVars ?? null } : null
}
