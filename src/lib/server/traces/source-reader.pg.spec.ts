import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbTraceSourceReader } from './source-reader'

/**
 * The traces source reader against real Postgres (the core's own tables). Skipped without
 * DATABASE_URL. Rows it makes are removed after. (Moved from modules/traces/db-store.pg.spec.ts.)
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('traces source reader (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const eventIds: string[] = []

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
  })

  afterAll(async () => {
    if (eventIds.length) await sql`delete from kernel_events where id in ${sql(eventIds)}`
    await sql.end()
  })

  it('reads tool.executed rows after the cursor and before `until`, with the run’s trace id', async () => {
    const t = new Date(Date.now() - 120_000)
    const trace = randomUUID()
    const [e] = await sql`insert into kernel_events (ts, type, principal_id, payload) values (${t.toISOString()}, 'tool.executed', 'user-jane',
      ${JSON.stringify({ tool: 'memory.list_tasks', auditClass: 'read', ok: true, durationMs: 4, traceId: trace, activity: 'Listed Jane’s tasks' })}::jsonb) returning id`
    eventIds.push(e!.id)
    const read = dbTraceSourceReader(db, async () => [])
    const rows = await read('tool_call', { at: new Date(t.getTime() - 1), id: '' }, new Date(), 10)
    const mine = rows.find((r) => r.localId === e!.id)!
    expect(mine).toMatchObject({ source: 'tool_call', tool: 'memory.list_tasks', ok: true, traceKey: trace, durationMs: 4, userId: 'user-jane' })
    expect(JSON.stringify(mine)).not.toContain('Jane')
    expect(await read('tool_call', mine.cursor, new Date(), 10)).not.toContainEqual(expect.objectContaining({ localId: e!.id }))
  })

  it('every table source reads without error (the SQL matches the schema)', async () => {
    const read = dbTraceSourceReader(db, async () => [])
    for (const source of ['llm_call', 'tool_call', 'run', 'job', 'upgrade'] as const) {
      const got = await read(source, { at: new Date(0), id: '' }, new Date(), 5)
      expect(got).toBeInstanceOf(Array)
      // Every row says who it ran for, or null — never missing (no-fallback: the key is always there).
      for (const r of got) expect(r).toHaveProperty('userId')
    }
  })
})
