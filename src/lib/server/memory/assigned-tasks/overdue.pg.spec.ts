import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbOverdueTasks } from './overdue'

/** The claim and the event against a database with migration 0310 applied (DATABASE_URL); skipped without it. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('tasks.overdue (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const assigner = `pg-overdue-a-${randomUUID()}`
  const assignee = `pg-overdue-b-${randomUUID()}`
  const ids: string[] = []

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
  })
  afterAll(async () => {
    await sql`delete from kernel_events where type = 'tasks.overdue' and payload->>'taskId' = any(${ids})`
    await sql`delete from assigned_tasks where assigner_id = ${assigner}`
    await sql.end()
  })

  async function task(over: { dueOn?: string | null; done?: boolean; announcedFor?: string } = {}) {
    const id = randomUUID()
    ids.push(id)
    await sql`insert into assigned_tasks (id, assigner_id, assignee_id, title, due_on, status, completed_at, created_via, overdue_announced_for)
      values (${id}, ${assigner}, ${assignee}, 'Send the deck', ${over.dueOn === undefined ? '2026-11-21' : over.dueOn}, ${over.done ? 'done' : 'open'}, ${over.done ? new Date().toISOString() : null}::timestamptz, 'person', ${over.announcedFor ?? null})`
    return id
  }
  const mine = async () => (await dbOverdueTasks(() => db).candidates('2026-11-23')).filter((c) => c.assigneeId === assignee)
  const events = (id: string) => sql`select principal_id, source, payload from kernel_events where type = 'tasks.overdue' and payload->>'taskId' = ${id}`

  it('offers only open tasks due before the day and not announced for it', async () => {
    const open = await task()
    await task({ done: true })
    await task({ dueOn: null })
    await task({ dueOn: '2026-11-23' })
    await task({ announcedFor: '2026-11-21' })
    const moved = await task({ announcedFor: '2026-11-10' })
    expect((await mine()).map((c) => c.id).sort()).toEqual([open, moved].sort())
  })

  it('two processes at once emit one event, with ids only; after that it is no candidate', async () => {
    const id = await task()
    const c = { id, assigneeId: assignee, dueOn: '2026-11-21' }
    const store = dbOverdueTasks(() => db)
    expect((await Promise.all([store.announce(c), store.announce(c)])).sort()).toEqual([false, true])
    expect(await store.announce(c)).toBe(false)
    expect([...(await events(id))]).toEqual([{ principal_id: null, source: 'urn:eigenenterprise:module:memory', payload: { taskId: id, assigneeId: assignee } }])
    expect((await mine()).map((x) => x.id)).not.toContain(id)
  })

  it('a task completed in between is not told', async () => {
    const id = await task({ done: true })
    expect(await dbOverdueTasks(() => db).announce({ id, assigneeId: assignee, dueOn: '2026-11-21' })).toBe(false)
    expect(await events(id)).toHaveLength(0)
  })
})
