import type postgres from 'postgres'

/** The sentence a person sees when no database connection came free in time (HTTP 503). */
export const POOL_EXHAUSTED_SENTENCE =
  'The company app is overloaded right now; try again in a moment.'

/**
 * No pooled connection came free within the acquire deadline (incident 2026-12-03). Thrown instead
 * of waiting forever; the request hook turns it into HTTP 503 with POOL_EXHAUSTED_SENTENCE.
 */
export class PoolExhaustedError extends Error {
  readonly pool: string
  readonly size: number
  readonly inUse: number
  readonly waiting: number
  readonly waitedMs: number
  constructor(input: { pool: string; size: number; inUse: number; waiting: number; waitedMs: number }) {
    super(
      `no ${input.pool} database connection came free within ${input.waitedMs} ms ` +
        `(pool size ${input.size}, ${input.inUse} in use, ${input.waiting} waiting)`,
    )
    this.name = 'PoolExhaustedError'
    this.pool = input.pool
    this.size = input.size
    this.inUse = input.inUse
    this.waiting = input.waiting
    this.waitedMs = input.waitedMs
  }
}

export type PoolStats = { pool: string; size: number; inUse: number; waiting: number }

export type PoolGate = {
  /** A dedicated connection, or PoolExhaustedError once `timeoutMs` (default: the gate's) has passed. */
  reserve(timeoutMs?: number): Promise<postgres.ReservedSql>
  stats(): PoolStats
}

/**
 * Wraps a pool's `reserve()` with an acquire deadline and counts what it hands out: `inUse` =
 * reserved through this gate and not yet released, `waiting` = reserve calls still queued. A wait
 * that runs out leaves its queue slot behind (postgres.js cannot withdraw it); the connection that
 * eventually arrives for it is released at once, so nothing leaks.
 */
export function createPoolGate(input: {
  name: string
  size: number
  timeoutMs: number
  reserve: () => Promise<postgres.ReservedSql>
  log?: (line: string, stats: PoolStats & { waitedMs: number }) => void
}): PoolGate {
  let inUse = 0
  let waiting = 0
  const log = input.log ?? ((line, stats) => console.error(line, stats))
  const stats = (): PoolStats => ({ pool: input.name, size: input.size, inUse, waiting })

  const track = (reserved: postgres.ReservedSql): postgres.ReservedSql => {
    inUse += 1
    const release = reserved.release.bind(reserved)
    let released = false
    reserved.release = () => {
      if (released) return
      released = true
      inUse -= 1
      release()
    }
    return reserved
  }

  return {
    stats,
    reserve(timeoutMs = input.timeoutMs) {
      const started = Date.now()
      waiting += 1
      let timedOut = false
      let settled = false
      const pending = input.reserve()
      return new Promise<postgres.ReservedSql>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          timedOut = true
          waiting -= 1
          const err = new PoolExhaustedError({ ...stats(), waitedMs: Date.now() - started })
          log(`[db-pool] ${err.message}`, { ...stats(), waitedMs: err.waitedMs })
          reject(err)
        }, timeoutMs)
        pending.then(
          (reserved) => {
            if (timedOut) {
              // Arrived after its caller gave up: straight back to the pool.
              reserved.release()
              return
            }
            settled = true
            clearTimeout(timer)
            waiting -= 1
            resolve(track(reserved))
          },
          (err: unknown) => {
            if (timedOut) return
            settled = true
            clearTimeout(timer)
            waiting -= 1
            reject(err)
          },
        )
      })
    },
  }
}
