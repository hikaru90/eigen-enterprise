import type postgres from 'postgres'
import { describe, expect, it, vi } from 'vitest'
import { PoolExhaustedError, type PoolGate } from './pool-gate'
import { openRequestDb, RequestDbEndedError } from './request-db'

/** A fake reserved connection recording every statement in order. */
function fakeConn() {
  const log: string[] = []
  const pending = (text: string, rows: unknown[] = [{ ok: 1 }]) => {
    log.push(text)
    const p = Promise.resolve(rows) as Promise<unknown[]> & { values: () => Promise<unknown[]> }
    p.values = () => {
      log.push(`values:${text}`)
      return Promise.resolve(rows.map((r) => Object.values(r as object)))
    }
    return p
  }
  const conn = ((strings: TemplateStringsArray, ...args: unknown[]) =>
    pending(strings.join('?') + (args.length ? ` [${args.join(',')}]` : ''))) as unknown as postgres.ReservedSql & {
    log: string[]
  }
  Object.assign(conn, {
    log,
    unsafe: (q: string) => pending(q),
    release: vi.fn(() => log.push('release')),
    begin: async (fn: (c: unknown) => unknown) => {
      log.push('begin')
      const out = await fn(conn)
      log.push('commit')
      return out
    },
  })
  return conn
}

function gateFor(conn: ReturnType<typeof fakeConn>, reserve?: () => Promise<postgres.ReservedSql>) {
  const gate: PoolGate & { reserve: ReturnType<typeof vi.fn> } = {
    reserve: vi.fn(reserve ?? (async () => conn)),
    stats: () => ({ pool: 'request', size: 2, inUse: 0, waiting: 0 }),
  }
  return gate
}

/** A stand-in for drizzle: exposes the client it was given. */
const wrap = (client: postgres.Sql) => ({ client }) as never

function open(gate: PoolGate, userId = 'u-1') {
  const onEnd = vi.fn()
  const prepare = vi.fn()
  const rdb = openRequestDb({ userId, gate, options: {} as never, prepare, wrap, onEnd })
  const client = (rdb.db as unknown as { client: postgres.Sql }).client
  return { rdb, client, onEnd, prepare }
}

describe('openRequestDb: the request connection is reserved lazily (incident 2026-12-03)', () => {
  it('reserves nothing until the first query, and closing an unused handle releases nothing', async () => {
    const conn = fakeConn()
    const gate = gateFor(conn)
    const { rdb, onEnd } = open(gate)
    expect(gate.reserve).not.toHaveBeenCalled()
    await rdb.close()
    expect(gate.reserve).not.toHaveBeenCalled()
    expect(rdb.reserved).toBe(false)
    expect(onEnd).toHaveBeenCalledWith(rdb.db)
  })

  it('the first query reserves once and runs the tenant session (SET ROLE, app.current_user_id) before it; concurrent queries share the connection', async () => {
    const conn = fakeConn()
    const gate = gateFor(conn)
    const { rdb, client, prepare } = open(gate, 'alice')
    const [a, b] = await Promise.all([client.unsafe('select a', []), client.unsafe('select b', []).values()])
    expect(a).toEqual([{ ok: 1 }])
    expect(b).toEqual([[1]])
    expect(gate.reserve).toHaveBeenCalledTimes(1)
    expect(prepare).toHaveBeenCalledWith(conn)
    expect(rdb.reserved).toBe(true)
    const setUser = conn.log.findIndex((l) => l.includes('set_config') && l.includes('alice'))
    expect(conn.log[0]).toBe('SET ROLE "eigen_app"')
    expect(setUser).toBeGreaterThan(0)
    expect(conn.log.indexOf('select a')).toBeGreaterThan(setUser)
    expect(conn.log.indexOf('values:select b')).toBeGreaterThan(setUser)
  })

  it('db.transaction() (client.begin) runs on the reserved connection', async () => {
    const conn = fakeConn()
    const { client } = open(gateFor(conn))
    const out = await (client.begin as unknown as (fn: (c: unknown) => Promise<string>) => Promise<string>)(
      async (tx) => {
        expect(tx).toBe(conn)
        return 'done'
      },
    )
    expect(out).toBe('done')
    expect(conn.log.slice(-2)).toEqual(['begin', 'commit'])
  })

  it('close resets the tenant session and releases; a query after close fails loud instead of reserving again', async () => {
    const conn = fakeConn()
    const gate = gateFor(conn)
    const { rdb, client } = open(gate)
    await client.unsafe('select 1', [])
    await rdb.close()
    expect(conn.log.slice(-3)).toEqual(["select set_config('app.current_user_id', '', false)", 'RESET ROLE', 'release'])
    await expect(client.unsafe('select 2', [])).rejects.toBeInstanceOf(RequestDbEndedError)
    expect(gate.reserve).toHaveBeenCalledTimes(1)
    await rdb.close()
    expect(conn.release).toHaveBeenCalledTimes(1)
  })

  it('remembers a PoolExhaustedError even when the route caught it (the hook answers 503)', async () => {
    const err = new PoolExhaustedError({ pool: 'request', size: 2, inUse: 2, waiting: 0, waitedMs: 10 })
    const { rdb, client } = open(gateFor(fakeConn(), () => Promise.reject(err)))
    await expect(client.unsafe('select 1', [])).rejects.toBe(err)
    expect(rdb.exhausted).toBe(err)
    expect(rdb.reserved).toBe(false)
  })

  it('a tenant session that fails to activate gives the connection back and fails the query', async () => {
    const conn = fakeConn()
    ;(conn as unknown as { unsafe: (q: string) => Promise<unknown> }).unsafe = async (q: string) => {
      if (q.startsWith('SET ROLE')) throw new Error('role "eigen_app" does not exist')
      return []
    }
    const { rdb, client } = open(gateFor(conn))
    await expect(client.unsafe('select 1', [])).rejects.toThrow('role "eigen_app" does not exist')
    expect(conn.release).toHaveBeenCalledTimes(1)
    expect(rdb.reserved).toBe(false)
  })
})
