import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import {
  appDbAsyncLocal,
  appReservedSqlAsyncLocal,
  endScopedDb,
  inActiveRequest,
  requestScopeAsyncLocal,
  type AppDatabase,
  type RequestScope,
} from './context'
import { backgroundPoolMax, poolAcquireTimeoutMs, requestPoolMax, statementPoolMax } from './pool-config'
import { createPoolGate, type PoolGate } from './pool-gate'
import { openRequestDb } from './request-db'
import { getRuntimeDatabaseUrl } from './runtime-url'
import * as schema from './schema'
import { tenantUserAsyncLocal } from './tenant-context'
import { activateTenantDbSession, deactivateTenantDbSession } from './tenant-session'

export { getDb, appDbAsyncLocal, appReservedSqlAsyncLocal, inActiveRequest } from './context'
export type { AppDatabase } from './context'
export { PoolExhaustedError, POOL_EXHAUSTED_SENTENCE, type PoolStats } from './pool-gate'
export { RequestDbEndedError } from './request-db'
export { activateTenantDbSession, deactivateTenantDbSession, appDbRole } from './tenant-session'
export { withBillingUserDbRead } from './billing-db-read'

/**
 * Run `fn` with RLS scoped to `userId` (eval metadata tables, etc.).
 */
export async function withDbUser<T>(
  userId: string,
  fn: (db: AppDatabase) => Promise<T>,
): Promise<T> {
  const reserved = await appSql.reserve()
  try {
    await activateTenantDbSession(reserved, userId)
    const scopedDb = createScopedDrizzle(reserved)
    const run = () => appDbAsyncLocal.run(scopedDb, () => fn(scopedDb))
    const withTenant = () =>
      tenantUserAsyncLocal.run(userId, () => appReservedSqlAsyncLocal.run(reserved, run))
    return await withTenant()
  } finally {
    await deactivateTenantDbSession(reserved).catch(() => {})
    await reserved.release()
  }
}

/**
 * App-facing Postgres pools (incident 2026-12-03: plan/incident-2026-12-03-cerberus-pool-exhaustion.md).
 *
 * Both connect with DATABASE_URL (often the DB owner / superuser for migrations and Studio). Each
 * reserved connection calls SET ROLE to the non-superuser APP_DB_ROLE (default eigen_app) before
 * set_config('app.current_user_id', …) so row-level security applies even when the pool user is a
 * superuser.
 *
 * - The request pool (`DB_POOL_MAX`, default 20) serves HTTP requests. A request reserves its
 *   connection lazily, on its first query (`withRequestDb`, request-db.ts), so reading an upload
 *   body before touching the DB holds no connection.
 * - The background pool (`DB_BACKGROUND_POOL_MAX`, default 10) serves everything outside a request:
 *   the job-queue ticker, notification dispatch, backup / release-notice ticks, module ticks
 *   (repos, recap, co-workers), boot work. Request pressure cannot stop jobs and a stuck job
 *   cannot take the requests down.
 * - Every reservation through a gate waits at most `DB_POOL_ACQUIRE_TIMEOUT_MS` (default 10 s),
 *   then throws PoolExhaustedError (logged with pool size, in use, waiting); a request answers 503.
 *
 * - Statements run directly on `appSql` (one query, or `begin`) have pools of their own
 *   (`DB_STATEMENT_POOL_MAX`, default 5 each for requests and background). Their caller usually
 *   holds a reserved connection already; taken from that same pool, N callers that fill it each
 *   wait, with no deadline, for a connection the others hold (incident 2026-12-07: 20 Drive
 *   thumbnails, plan/incident-2026-12-07-cerberus-pool-deadlock.md). A statement never waits on a
 *   reserved connection, so it always finishes and its caller gives its own back.
 *
 * `appSql` routes each use by its caller (inside an active request, or background): `reserve()` to
 * that caller's reserved pool through its gate (the deadline), everything else to its statement pool.
 * `attachReservedBeginIfMissing` patches a `begin()` method onto every reserved handle so that
 * Drizzle `db.transaction()` works correctly (it calls `client.begin()` internally).
 */
const databaseUrl = getRuntimeDatabaseUrl()
const acquireTimeoutMs = poolAcquireTimeoutMs()
const requestSize = requestPoolMax()
const backgroundSize = backgroundPoolMax()
const requestPool = postgres(databaseUrl, { max: requestSize, idle_timeout: 30 })
const backgroundPool = postgres(databaseUrl, { max: backgroundSize, idle_timeout: 30 })
const statementSize = statementPoolMax()
const requestStatementPool = postgres(databaseUrl, { max: statementSize, idle_timeout: 30 })
const backgroundStatementPool = postgres(databaseUrl, { max: statementSize, idle_timeout: 30 })

// Drizzle's driver turns postgres.js's date/time/json parsers off on the client it wraps (by
// mutating `options`). Raw SQL sees the same values whichever pool it lands on.
drizzle(requestPool)
drizzle(backgroundPool)
drizzle(requestStatementPool)
drizzle(backgroundStatementPool)

export const requestPoolGate: PoolGate = createPoolGate({
  name: 'request',
  size: requestSize,
  timeoutMs: acquireTimeoutMs,
  reserve: () => requestPool.reserve(),
})

export const backgroundPoolGate: PoolGate = createPoolGate({
  name: 'background',
  size: backgroundSize,
  timeoutMs: acquireTimeoutMs,
  reserve: () => backgroundPool.reserve(),
})

const currentPool = (): { sql: postgres.Sql; gate: PoolGate } =>
  inActiveRequest()
    ? { sql: requestStatementPool, gate: requestPoolGate }
    : { sql: backgroundStatementPool, gate: backgroundPoolGate }

/**
 * The app's pooled `postgres` handle: each call or property read lands on the caller's statement
 * pool (the request one inside an active request, the background one outside); `reserve()` takes
 * from the caller's reserved pool and waits at most the acquire deadline. LISTEN (`appSql.listen`) opens its own connection either way.
 */
export const appSql: postgres.Sql = new Proxy((() => {}) as unknown as postgres.Sql, {
  apply(_target, _this, args: unknown[]) {
    return (currentPool().sql as unknown as (...a: unknown[]) => unknown)(...args)
  },
  get(_target, prop) {
    const { sql, gate } = currentPool()
    if (prop === 'reserve') return () => gate.reserve()
    if (prop === 'end')
      throw new Error('appSql spans several pools: end them with closeAppDbPool(), not appSql.end()')
    return Reflect.get(sql, prop)
  },
  set(_target, prop) {
    throw new Error(`appSql spans several pools: ${String(prop)} cannot be set on it`)
  },
})

export async function closeAppDbPool(): Promise<void> {
  await Promise.all(
    [requestPool, backgroundPool, requestStatementPool, backgroundStatementPool].map((p) => p.end({ timeout: 1 })),
  )
}

/**
 * Runs one HTTP request (src/hooks.server.ts) with its lazily reserved DB handle as `getDb()`.
 * The connection is reserved on the first query and released when `fn` settles. A request that
 * could not get a connection in time throws PoolExhaustedError here, even when a route caught it
 * (or SvelteKit turned it into a 500), so the hook answers 503.
 */
export async function withRequestDb<T>(
  userId: string,
  fn: () => T | Promise<T>,
): Promise<Awaited<T>> {
  const scope: RequestScope = { ended: false }
  const requestDb = openRequestDb({
    userId,
    gate: requestPoolGate,
    options: requestPool.options,
    prepare: prepareReservedHandle,
    wrap: (client) => drizzle(client, { schema }),
    onEnd: endScopedDb,
  })
  try {
    const out: Awaited<T> = await requestScopeAsyncLocal.run(scope, () =>
      appDbAsyncLocal.run(requestDb.db, fn),
    )
    if (requestDb.exhausted) throw requestDb.exhausted
    return out
  } catch (err) {
    throw requestDb.exhausted ?? err
  } finally {
    scope.ended = true
    await requestDb.close()
  }
}

/**
 * Health probe (GET /healthz): reserves a request-pool connection within `timeoutMs` and runs
 * `select 1` within what is left of it. Resolves when the pool serves; rejects with the reason.
 */
export async function probeRequestPool(timeoutMs: number): Promise<void> {
  const started = Date.now()
  const conn = await requestPoolGate.reserve(timeoutMs)
  const query = conn`select 1 as ok`.execute()
  // Released once the query settles, never mid-query (the connection goes back clean).
  void query.then(
    () => conn.release(),
    () => conn.release(),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`select 1 did not answer within ${timeoutMs} ms`)),
          Math.max(0, timeoutMs - (Date.now() - started)),
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

type ReservedSql = postgres.Sql

/**
 * `postgres.reserve()` returns an inner `Sql` handle without `begin()` (unlike the pool root).
 * Drizzle's postgres-js session calls `client.begin()` for `db.transaction()`, so we attach a
 * `begin` that issues `BEGIN` / `COMMIT` / `ROLLBACK` on this reserved connection, plus
 * `savepoint` for nested Drizzle transactions.
 */
function attachReservedBeginIfMissing(reserved: ReservedSql): void {
  const extended = reserved as ReservedSql & {
    begin?: unknown
    savepoint?: unknown
  }
  if (typeof extended.begin === 'function') return

  extended.begin = (async (
    optionsOrFn?: string | ((sql: ReservedSql) => unknown | Promise<unknown>),
    maybeFn?: (sql: ReservedSql) => unknown | Promise<unknown>,
  ): Promise<unknown> => {
    let options = ''
    let fn: (sql: ReservedSql) => unknown | Promise<unknown>
    if (typeof optionsOrFn === 'function') {
      fn = optionsOrFn
    } else {
      options = optionsOrFn ?? ''
      if (typeof maybeFn !== 'function') {
        throw new TypeError('begin(options, fn) requires a callback')
      }
      fn = maybeFn
    }

    const beginSql =
      options.trim().length === 0 ? 'begin' : `begin ${options.replace(/[^a-z ]/gi, '')}`

    await reserved.unsafe(beginSql)

    let savepoints = 0

    const savepoint = async (
      nameOrFn: string | ((sql: ReservedSql) => unknown | Promise<unknown>),
      maybeSpFn?: (sql: ReservedSql) => unknown | Promise<unknown>,
    ): Promise<unknown> => {
      let spFn: (sql: ReservedSql) => unknown | Promise<unknown>
      let name: string | undefined
      if (typeof maybeSpFn === 'function') {
        name = String(nameOrFn)
        spFn = maybeSpFn
      } else if (typeof nameOrFn === 'function') {
        spFn = nameOrFn
        name = undefined
      } else {
        throw new TypeError('savepoint requires a callback')
      }

      const sp = 's' + savepoints++ + (name ? '_' + name : '')
      await reserved`savepoint ${reserved(sp)}`
      try {
        const out = await Promise.resolve(spFn(reserved))
        await reserved`release savepoint ${reserved(sp)}`
        return out
      } catch (err) {
        await reserved`rollback to savepoint ${reserved(sp)}`
        throw err
      }
    }

    extended.savepoint = savepoint

    try {
      const result = await Promise.resolve(fn(reserved))
      await reserved.unsafe('commit')
      return result
    } catch (err) {
      await reserved.unsafe('rollback')
      throw err
    } finally {
      delete extended.savepoint
    }
  }) as unknown as NonNullable<ReservedSql['begin']>
}

/**
 * `postgres.js` connections from `reserve()` are `Sql` handles without `options`.
 * Drizzle's postgres-js driver expects `client.options` (see drizzle `construct`), so we attach the pool's options.
 */
export function createScopedDrizzle(reserved: postgres.Sql): AppDatabase {
  prepareReservedHandle(reserved)
  return drizzle(reserved, { schema })
}

/** Makes a `reserve()` handle drizzle-ready: the pool's `options`, plus `begin`/`savepoint`. Pools already are. */
function prepareReservedHandle(reserved: postgres.Sql): void {
  // appSql forwards to a pool root, which has both already.
  if (reserved === appSql) return
  if (!(reserved as { options?: unknown }).options) {
    Object.assign(reserved as postgres.Sql & { options: (typeof appSql)['options'] }, {
      options: appSql.options,
    })
  }
  attachReservedBeginIfMissing(reserved)
}

let pooledCompanyDb: AppDatabase | undefined

/**
 * A handle for company-level tables (kernel tables: no RLS, no tenant scoping): the request's handle
 * inside a request, the pooled app handle outside one. Background loops (the orchestrator poll, the
 * backup health tick) run outside any request, where `getDb()` throws by design.
 */
export function companyDb(): AppDatabase {
  const scoped = appDbAsyncLocal.getStore()
  if (scoped) return scoped
  pooledCompanyDb ??= createScopedDrizzle(appSql)
  return pooledCompanyDb
}
