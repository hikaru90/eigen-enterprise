import { appSql, createScopedDrizzle } from '$lib/server/db'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The recap's db handle: a drizzle instance over the app pool (the tick runs outside any request;
 * the kernel and gateway tables it reads carry no RLS). Imported lazily by official.ts, so loading
 * the module touches no database.
 */
export function recapDb(): AppDatabase {
  return createScopedDrizzle(appSql)
}
