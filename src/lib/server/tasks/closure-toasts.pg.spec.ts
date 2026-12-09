import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'

vi.mock('$lib/server/crypto/tenant-encryption', () => ({
  encryptCompanyValueVia: async (_db: unknown, i: { userId: string; plaintext: string }) => `sealed:${i.userId}:${i.plaintext}`,
  decryptCompanyValueVia: async (_db: unknown, i: { userId: string; ciphertext: string }) =>
    i.ciphertext.slice(`sealed:${i.userId}:`.length),
}))

const { closureToastsSince, recordClosure } = await import('./closures')

/** The closure toasts the presence heartbeat carries (migration 0260, DATABASE_URL); skipped without it. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('closure toasts since a cursor (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = randomUUID()
  const ana = `pg-toast-ana-${tag}`
  const ben = `pg-toast-ben-${tag}`
  const bot = `pg-toast-bot-${tag}`
  const ids = [ana, ben, bot]
  const start = new Date('2031-03-01T00:00:00Z')
  const at = (min: number) => new Date(start.getTime() + min * 60_000)
  const ours = (r: { closures: Array<{ who: { id: string } }> }) => r.closures.filter((c) => ids.includes(c.who.id))

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
    for (const [id, kind] of [[ana, 'human'], [ben, 'human'], [bot, 'coworker']] as const)
      await sql`insert into "user" (id, name, email, kind, image) values (${id}, ${id.split('-')[2]!}, ${`${id}@test.invalid`}, ${kind}, ${kind === 'human' ? `/pic/${id}` : null})`
  })
  afterAll(async () => {
    await sql`delete from task_closure where principal_id in ${sql(ids)}`
    await sql`delete from user_preference where user_id in ${sql(ids)}`
    await sql`delete from "user" where id in ${sql(ids)}`
    await sql.end()
  })

  it('starts at now with nothing, then returns people’s closes but never mine or an AI co-worker’s', async () => {
    const first = await closureToastsSince(db, ben, null, start)
    expect(first).toEqual({ closures: [], cursor: { at: start.toISOString(), id: '00000000-0000-0000-0000-000000000000' } })

    await recordClosure(db, { principalId: ana, taskStore: 'assigned', taskRef: randomUUID(), closedAt: at(1), projectEntityId: null, shared: true, title: 'Ship the deck' })
    await recordClosure(db, { principalId: ana, taskStore: 'thought', taskRef: randomUUID(), closedAt: at(2), projectEntityId: null, shared: false, title: null })
    await recordClosure(db, { principalId: ben, taskStore: 'thought', taskRef: randomUUID(), closedAt: at(3), projectEntityId: null, shared: false, title: null })
    await recordClosure(db, { principalId: bot, taskStore: 'agent', taskRef: randomUUID(), closedAt: at(4), projectEntityId: null, shared: true, title: 'Bot work' })

    const second = await closureToastsSince(db, ben, first.cursor)
    expect(ours(second).map((c) => [c.who, c.title, c.shared])).toEqual([
      [{ id: ana, name: 'ana', picture: `/pic/${ana}` }, 'Ship the deck', true],
      [{ id: ana, name: 'ana', picture: `/pic/${ana}` }, null, false],
    ])
    // The cursor walks past everything it saw, toasted or not: the next beat has nothing new.
    expect(ours(await closureToastsSince(db, ben, second.cursor))).toEqual([])
  })

  it('returns nothing while the viewer has switched the toasts off', async () => {
    const cursor = { at: at(10).toISOString(), id: '00000000-0000-0000-0000-000000000000' }
    await recordClosure(db, { principalId: ana, taskStore: 'thought', taskRef: randomUUID(), closedAt: at(11), projectEntityId: null, shared: false, title: null })
    await sql`insert into user_preference (user_id, task_closure_toasts_enabled) values (${ben}, false)`
    const off = await closureToastsSince(db, ben, cursor)
    expect(ours(off)).toEqual([])
    expect(off.cursor.at > cursor.at).toBe(true)
    await sql`update user_preference set task_closure_toasts_enabled = true where user_id = ${ben}`
    expect(ours(await closureToastsSince(db, ben, cursor)).length).toBe(1)
  })
})
