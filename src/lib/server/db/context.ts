import type * as schema from './schema'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type postgres from 'postgres'
import { AsyncLocalStorage } from 'node:async_hooks'

export type AppDatabase = PostgresJsDatabase<typeof schema>

/** Handles whose request has ended: work that outlives its request no longer sees them. */
const endedHandles = new WeakSet<object>()

/**
 * The scoped DB handle of the active request (or `withDbUser` run). Work a request started that
 * outlives it (a fire-and-forget promise, a stream body) inherits this context; once the request
 * has ended, `getStore()` answers undefined there, so it is outside the request: `getDb()` throws
 * and `companyDb()` / the `getStore() ?? pooled` helpers use the pool, instead of queries on a
 * connection the request already gave back (incident 2026-12-03).
 */
class ScopedDbStorage extends AsyncLocalStorage<AppDatabase> {
  override getStore(): AppDatabase | undefined {
    const db = super.getStore()
    return db && endedHandles.has(db) ? undefined : db
  }
}

export const appDbAsyncLocal: AsyncLocalStorage<AppDatabase> = new ScopedDbStorage()

/** Marks a scoped handle ended (its request finished): see ScopedDbStorage. */
export function endScopedDb(db: AppDatabase): void {
  endedHandles.add(db)
}

/** Reserved `postgres` handle for the active scoped DB context (eval / withDbUser). */
export const appReservedSqlAsyncLocal = new AsyncLocalStorage<postgres.Sql>()

/** One HTTP request, for picking the pool: `ended` flips when the request hook's `finally` runs. */
export type RequestScope = { ended: boolean }

export const requestScopeAsyncLocal = new AsyncLocalStorage<RequestScope>()

/** True inside an HTTP request that has not ended yet (request pool); false for background work (background pool). */
export function inActiveRequest(): boolean {
  const scope = requestScopeAsyncLocal.getStore()
  return scope !== undefined && !scope.ended
}

export function getDb(): AppDatabase {
  const db = appDbAsyncLocal.getStore()
  if (!db) {
    throw new Error('getDb() was called outside an active request (missing app DB context)')
  }
  return db
}
