import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

/**
 * Repro of incident 2026-12-03 (plan/incident-2026-12-03-cerberus-pool-exhaustion.md, P0 step 1)
 * against the test DB (`npm run db:up`, :5433; skipped without DATABASE_URL). A request pool of 2:
 * two requests stalled on their upload body must not keep a third request, or a background tick,
 * from the database; a request that cannot get a connection fails loud within the acquire
 * deadline; a body that stops sending is aborted within the body deadline and frees its connection.
 *
 * This drives `withRequestDb` (what `src/hooks.server.ts` wraps every request in) with real
 * postgres.js pools, not the full SvelteKit server: the hook adds nothing between the two.
 */

const url = process.env.DATABASE_URL?.trim()

type DbModule = typeof import('./index')
type BodyModule = typeof import('$lib/server/http/body-deadline')

/** Rejects when `p` has not settled within `ms` (so a hang fails the test instead of hanging it). */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what}: still waiting after ${ms} ms (hung)`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe.skipIf(!url)('request pool exhaustion (incident 2026-12-03 repro)', () => {
  let db: DbModule
  let body: BodyModule
  /** Stalled bodies of the current test: errored afterwards so their requests end. */
  let stalls: ReadableStreamDefaultController<Uint8Array>[] = []
  let inflight: Promise<unknown>[] = []

  beforeAll(async () => {
    process.env.DB_POOL_MAX = '2'
    process.env.DB_BACKGROUND_POOL_MAX = '1'
    process.env.DB_POOL_ACQUIRE_TIMEOUT_MS = '400'
    db = await import('./index')
    body = await import('$lib/server/http/body-deadline')
  })

  afterEach(async () => {
    for (const c of stalls) {
      try {
        c.error(new Error('test over'))
      } catch {
        /* already closed */
      }
    }
    stalls = []
    await Promise.allSettled(inflight)
    inflight = []
  })

  afterAll(async () => {
    await db?.closeAppDbPool()
  })

  /** An upload that sends its headers and half a multipart body, then nothing. */
  function stalledUpload(): Request {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        stalls.push(c)
        c.enqueue(new TextEncoder().encode('--x\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n\r\nhalf'))
      },
    })
    return new Request('http://localhost/api/drive/upload', {
      method: 'POST',
      body: stream,
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      duplex: 'half',
    } as RequestInit)
  }

  const selectOne = async () => {
    const rows = await db.getDb().execute(sql`select 1 as ok`)
    return Number((rows as unknown as Array<{ ok: number }>)[0]?.ok)
  }

  /** Starts a request in the background; it is awaited (settled) after the test. */
  function background<T>(p: Promise<T>): Promise<T> {
    inflight.push(p)
    p.catch(() => {})
    return p
  }

  it('two requests waiting on a stalled upload body do not keep a third request from the database', async () => {
    // The upload route reads its body before its first DB call, as the Drive upload does.
    for (let i = 0; i < 2; i++) background(db.withRequestDb('', async () => stalledUpload().formData()))
    await tick(50)
    await expect(within(db.withRequestDb('', selectOne), 3000, 'third request')).resolves.toBe(1)
  })

  it('a request that cannot get a connection fails loud (PoolExhaustedError) within the acquire deadline', async () => {
    // Two requests that did DB work (so hold their connection) and then wait on a stalled body.
    for (let i = 0; i < 2; i++)
      background(
        db.withRequestDb('', async () => {
          await selectOne()
          return stalledUpload().formData()
        }),
      )
    await tick(100)
    const started = Date.now()
    const third = within(db.withRequestDb('', selectOne), 3000, 'third request')
    await expect(third).rejects.toBeInstanceOf(db.PoolExhaustedError)
    await expect(third).rejects.toMatchObject({ pool: 'request', size: 2, inUse: 2 })
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('a stalled upload body is aborted within the body deadline and its connection comes back', async () => {
    const stalledReads = [0, 1].map(() =>
      background(
        db.withRequestDb('', async () => {
          await selectOne()
          return body.readBodyWithIdleDeadline(stalledUpload(), (r) => r.formData(), { idleMs: 200 })
        }),
      ),
    )
    for (const read of stalledReads)
      await expect(within(read, 3000, 'stalled upload')).rejects.toBeInstanceOf(body.RequestBodyStalledError)
    await expect(within(db.withRequestDb('', selectOne), 3000, 'request after the stall')).resolves.toBe(1)
  })

  it('the lazy handle keeps RLS and transactions: the tenant user is set on the reserved connection, db.transaction() and savepoints run there', async () => {
    const uid = await db.withRequestDb('u-pool-repro', async () =>
      db.getDb().transaction(async (tx) => {
        const inner = await tx.transaction(async (sp) =>
          sp.execute(sql`select current_setting('app.current_user_id') as uid, current_user as role`),
        )
        return (inner as unknown as Array<{ uid: string; role: string }>)[0]
      }),
    )
    expect(uid).toEqual({ uid: 'u-pool-repro', role: 'eigen_app' })
  })

  it('the health probe answers within its deadline: ok while the pool serves, PoolExhaustedError while it is held', async () => {
    await expect(within(db.probeRequestPool(2000), 3000, 'probe')).resolves.toBeUndefined()
    for (let i = 0; i < 2; i++)
      background(
        db.withRequestDb('', async () => {
          await selectOne()
          return stalledUpload().formData()
        }),
      )
    await tick(100)
    await expect(within(db.probeRequestPool(300), 3000, 'probe')).rejects.toBeInstanceOf(db.PoolExhaustedError)
  })

  /** Resolves for everyone once `n` callers arrived: each holds its connection at that point. */
  function barrier(n: number): () => Promise<void> {
    let arrived = 0
    let open!: () => void
    const all = new Promise<void>((r) => (open = r))
    return () => {
      if (++arrived === n) open()
      return all
    }
  }

  it('requests that hold every request connection can still run a pooled appSql statement (incident 2026-12-07: 20 Drive thumbnails)', async () => {
    // GET /api/drive/files/[id]/content: access check on the request's connection, then the storage
    // setting through appSql. On one shared pool each request waits for a connection the others hold.
    const everyoneHolds = barrier(2)
    const reads = [0, 1].map(() =>
      background(
        db.withRequestDb('', async () => {
          await selectOne()
          await everyoneHolds()
          const [row] = await db.appSql<Array<{ ok: number }>>`select 7 as ok`
          return Number(row?.ok)
        }),
      ),
    )
    await expect(within(Promise.all(reads), 3000, 'pooled statement inside full request pool')).resolves.toEqual([7, 7])
    await expect(within(db.withRequestDb('', selectOne), 3000, 'request afterwards')).resolves.toBe(1)
  })

  it('background work that holds every background connection can still run a pooled appSql statement', async () => {
    const out = db.withDbUser('', async () => {
      const [row] = await db.appSql<Array<{ ok: number }>>`select 8 as ok`
      return Number(row?.ok)
    })
    await expect(within(background(out), 3000, 'pooled statement inside full background pool')).resolves.toBe(8)
  })

  it('background work (outside a request) still reaches the database while requests hold the whole request pool', async () => {
    for (let i = 0; i < 2; i++)
      background(
        db.withRequestDb('', async () => {
          await selectOne()
          return stalledUpload().formData()
        }),
      )
    await tick(100)
    const rows = await within(db.companyDb().execute(sql`select 1 as ok`), 3000, 'background query')
    expect(Number((rows as unknown as Array<{ ok: number }>)[0]?.ok)).toBe(1)
    await expect(within(db.withDbUser('', async (scoped) => scoped.execute(sql`select 2 as ok`)), 3000, 'background withDbUser')).resolves.toBeDefined()
  })
})
