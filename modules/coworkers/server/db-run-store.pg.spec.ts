import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbCoworkerRunStore } from './db-run-store'

/**
 * The co-worker run store against real Postgres (the test DB), on a client set up like the app's
 * (prepared statements, Drizzle's own date serializers). Skipped without DATABASE_URL. Its rows are
 * removed after.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('co-worker run store (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  let coworkerUserId: string
  const runIds: string[] = []

  beforeAll(async () => {
    sql = postgres(url!, { max: 1, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
    const [someone] = await sql<{ id: string }[]>`select id from "user" limit 1`
    if (!someone) throw new Error('the test database has no user to hang a co-worker run on')
    coworkerUserId = someone.id
  })

  afterAll(async () => {
    if (runIds.length) await sql`delete from coworker_run where id in ${sql(runIds)}`
    await sql.end()
  })

  async function runningSince(at: Date): Promise<string> {
    // An ISO string: Drizzle's client takes timestamps as text (its own serializers on this client).
    const iso = at.toISOString()
    const [row] = await sql<{ id: string }[]>`
      insert into coworker_run (coworker_user_id, trigger_kind, status, triggered_at, started_at, heartbeat_at)
      values (${coworkerUserId}, 'rhythm', 'running', ${iso}, ${iso}, ${iso}) returning id`
    runIds.push(row!.id)
    return row!.id
  }

  it('interruptIfStale ends a run whose heartbeat is older than the cutoff, and leaves a beating one running', async () => {
    const store = dbCoworkerRunStore(async () => db)
    const now = new Date()
    const staleBefore = new Date(now.getTime() - 2 * 60_000)
    const stale = await runningSince(new Date(now.getTime() - 10 * 60_000))
    const beating = await runningSince(now)

    const ended = await store.interruptIfStale(stale, staleBefore, now)
    expect(ended?.status).toBe('failed')
    expect(ended?.stopReason).toBe('interrupted')
    expect(await store.interruptIfStale(beating, staleBefore, now)).toBeNull()

    // The connection is still good afterwards (a bad parameter used to leave it half-written).
    const [{ ok }] = await sql<{ ok: number }[]>`select 1 as ok`
    expect(ok).toBe(1)
    const [row] = await sql<{ status: string }[]>`select status from coworker_run where id = ${beating}`
    expect(row!.status).toBe('running')
  })
})
