import type postgres from 'postgres'
import { describe, expect, it, vi } from 'vitest'
import { createPoolGate, PoolExhaustedError } from './pool-gate'

/** A pool of `size` fake connections: reserve() waits while all are out, like postgres.js. */
function fakePool(size: number) {
  let free = size
  const waiters: Array<() => void> = []
  const releases = vi.fn()
  const reserve = () =>
    new Promise<postgres.ReservedSql>((resolve) => {
      const hand = () => {
        free -= 1
        const conn = {
          release: () => {
            releases()
            free += 1
            waiters.shift()?.()
          },
        } as unknown as postgres.ReservedSql
        resolve(conn)
      }
      if (free > 0) hand()
      else waiters.push(hand)
    })
  return { reserve, releases, free: () => free }
}

describe('createPoolGate (acquire deadline, incident 2026-12-03)', () => {
  it('hands out connections and counts them in use until released (release is idempotent)', async () => {
    const pool = fakePool(2)
    const gate = createPoolGate({ name: 'request', size: 2, timeoutMs: 1000, reserve: pool.reserve })
    const a = await gate.reserve()
    expect(gate.stats()).toEqual({ pool: 'request', size: 2, inUse: 1, waiting: 0 })
    a.release()
    a.release()
    expect(gate.stats().inUse).toBe(0)
    expect(pool.releases).toHaveBeenCalledTimes(1)
  })

  it('fails loud with PoolExhaustedError (pool, size, in use, waiting) once the deadline passes, and logs it', async () => {
    const pool = fakePool(1)
    const log = vi.fn()
    const gate = createPoolGate({ name: 'request', size: 1, timeoutMs: 30, reserve: pool.reserve, log })
    const held = await gate.reserve()
    const second = gate.reserve()
    expect(gate.stats().waiting).toBe(1)
    const err = await second.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PoolExhaustedError)
    expect(err).toMatchObject({ pool: 'request', size: 1, inUse: 1, waiting: 0 })
    expect((err as PoolExhaustedError).waitedMs).toBeGreaterThanOrEqual(25)
    expect((err as Error).message).toMatch(/pool size 1, 1 in use, 0 waiting/)
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/^\[db-pool\] no request database connection came free/),
      expect.objectContaining({ size: 1, inUse: 1 }),
    )
    // The connection that arrives for the abandoned wait goes straight back: nothing leaks.
    held.release()
    await new Promise((r) => setTimeout(r, 0))
    expect(pool.free()).toBe(1)
    expect(gate.stats()).toMatchObject({ inUse: 0, waiting: 0 })
  })

  it('a per-call deadline overrides the default (the health probe waits 2 s, not 10)', async () => {
    const pool = fakePool(1)
    const gate = createPoolGate({ name: 'request', size: 1, timeoutMs: 60_000, reserve: pool.reserve, log: () => {} })
    await gate.reserve()
    await expect(gate.reserve(20)).rejects.toBeInstanceOf(PoolExhaustedError)
  })

  it('a reserve that fails (connection refused) rejects with that error, not a deadline', async () => {
    const gate = createPoolGate({
      name: 'background',
      size: 3,
      timeoutMs: 1000,
      reserve: () => Promise.reject(new Error('connect ECONNREFUSED')),
    })
    await expect(gate.reserve()).rejects.toThrow('connect ECONNREFUSED')
    expect(gate.stats().waiting).toBe(0)
  })
})
