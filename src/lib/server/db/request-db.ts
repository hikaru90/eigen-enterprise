import type postgres from 'postgres'
import type { AppDatabase } from './context'
import { PoolExhaustedError, type PoolGate } from './pool-gate'
import { activateTenantDbSession, deactivateTenantDbSession } from './tenant-session'

/**
 * A request's DB handle that reserves its connection lazily, on the first query (incident
 * 2026-12-03). The old hook reserved before `resolve()`, so a request pinned a pooled connection
 * for its whole life, including reading its upload body; ten stalled uploads pinned the whole pool.
 *
 * RLS is unchanged: the connection is reserved from the request pool, `activateTenantDbSession`
 * (SET ROLE + app.current_user_id) runs on it before its first query, every later query and
 * `db.transaction()` of the request runs on that same connection, and `close()` resets the session
 * and releases it, only when one was reserved.
 *
 * The drizzle client below implements what drizzle's postgres-js driver calls on its client:
 * `options`, `unsafe(query, params)` (awaited, or `.values()` then awaited) and `begin(fn)`
 * (db.transaction; savepoints run on the reserved handle itself).
 */
export type RequestDb = {
  db: AppDatabase
  /** Whether a connection was ever reserved for this request. */
  readonly reserved: boolean
  /** The PoolExhaustedError this request hit, if it hit one (even when a route caught it). */
  readonly exhausted: PoolExhaustedError | null
  /** Ends the request's DB use: resets the tenant session and releases the connection, if reserved. */
  close(): Promise<void>
}

export class RequestDbEndedError extends Error {
  constructor() {
    super(
      'This request has ended, so its database handle can no longer be used. Work that outlives a ' +
        'request must not keep using the request handle: use companyDb() or withDbUser() instead.',
    )
    this.name = 'RequestDbEndedError'
  }
}

type LazyQuery = PromiseLike<unknown> & {
  values(): LazyQuery
  catch(onRejected: (err: unknown) => unknown): Promise<unknown>
  finally(onFinally: () => void): Promise<unknown>
}

export function openRequestDb(input: {
  userId: string
  gate: PoolGate
  /** The request pool's options (drizzle reads parsers/serializers from `client.options`). */
  options: postgres.Sql['options']
  /** Makes a reserved handle drizzle-ready (options, begin/savepoint). */
  prepare: (reserved: postgres.ReservedSql) => void
  /** drizzle(client, { schema }). */
  wrap: (client: postgres.Sql) => AppDatabase
  /** Marks the handle ended (context.ts endScopedDb). */
  onEnd: (db: AppDatabase) => void
}): RequestDb {
  let reserved: postgres.ReservedSql | null = null
  let reserving: Promise<postgres.ReservedSql> | null = null
  let ended = false
  let everReserved = false
  let exhausted: PoolExhaustedError | null = null

  const acquire = (): Promise<postgres.ReservedSql> => {
    if (ended) return Promise.reject(new RequestDbEndedError())
    if (reserved) return Promise.resolve(reserved)
    reserving ??= (async () => {
      let conn: postgres.ReservedSql
      try {
        conn = await input.gate.reserve()
      } catch (err) {
        if (err instanceof PoolExhaustedError) exhausted = err
        reserving = null
        throw err
      }
      try {
        await activateTenantDbSession(conn, input.userId)
        input.prepare(conn)
      } catch (err) {
        await deactivateTenantDbSession(conn).catch(() => {})
        conn.release()
        reserving = null
        throw err
      }
      everReserved = true
      reserved = conn
      return conn
    })()
    return reserving
  }

  const lazyQuery = (run: (conn: postgres.ReservedSql) => postgres.PendingQuery<postgres.Row[]>): LazyQuery => {
    let asValues = false
    let started: Promise<unknown> | null = null
    const start = () =>
      (started ??= acquire().then((conn) => {
        const q = run(conn)
        return asValues ? q.values() : q
      }))
    const query: LazyQuery = {
      values() {
        asValues = true
        return query
      },
      then(onFulfilled, onRejected) {
        return start().then(onFulfilled, onRejected)
      },
      catch(onRejected) {
        return start().catch(onRejected)
      },
      finally(onFinally) {
        return start().finally(onFinally)
      },
    }
    return query
  }

  const client = {
    options: input.options,
    unsafe: (query: string, params?: postgres.ParameterOrJSON<never>[], opts?: postgres.UnsafeQueryOptions) =>
      lazyQuery((conn) => conn.unsafe(query, params, opts)),
    begin: async (...args: unknown[]) => {
      const conn = await acquire()
      return (conn.begin as (...a: unknown[]) => Promise<unknown>)(...args)
    },
  } as unknown as postgres.Sql

  const db = input.wrap(client)

  return {
    db,
    get reserved() {
      return everReserved
    },
    get exhausted() {
      return exhausted
    },
    async close() {
      if (ended) return
      ended = true
      input.onEnd(db)
      const conn = reserved ?? (reserving ? await reserving.catch(() => null) : null)
      reserved = null
      if (!conn) return
      try {
        await deactivateTenantDbSession(conn).catch(() => {})
      } finally {
        conn.release()
      }
    },
  }
}
