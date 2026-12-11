import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dbRecapStore, type RecapDb } from './db-store'
import * as schema from './schema'

/**
 * The recap's tables against real Postgres (the test DB, :5433, migration 0234 applied): a day is
 * claimed once (also by two claims at the same moment), a failed day is taken back while attempts
 * are left, the switch defaults to "no choice", the company time zone is one row. Needs DATABASE_URL.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('recap store (Postgres)', () => {
  let sql: postgres.Sql
  let db: RecapDb
  const members: string[] = []
  const at = new Date('2026-12-03T07:30:00Z')

  const member = async () => {
    const id = `pg-recap-${randomUUID()}`
    members.push(id)
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${id}, 'Recap spec', ${`${id}@example.com`}, true, now(), now())`
    return id
  }
  const claimOf = (memberId: string, day = '2026-12-03') => ({
    memberId,
    day,
    timeZone: 'Europe/Berlin',
    windowStart: new Date('2026-12-02T07:30:00Z'),
    windowEnd: at,
    at,
  })

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    db = drizzle(sql, { schema })
  })

  afterAll(async () => {
    if (members.length) await sql`delete from "user" where id = any(${members})`
    await sql.end()
  })

  it('claims a member’s day once, also when two claims race', async () => {
    const store = dbRecapStore(db)
    const id = await member()
    const [a, b] = await Promise.all([store.claim(claimOf(id)), store.claim(claimOf(id))])
    expect([a, b].filter((x) => x !== null)).toHaveLength(1)
    const held = (a ?? b)!
    expect(held).toMatchObject({ memberId: id, day: '2026-12-03', status: 'pending', attempts: 1 })
    await store.finish(held.id, { status: 'sent', body: 'You have 1 unread message.' }, at)
    expect(await store.claim(claimOf(id))).toBeNull()
    expect(await store.newestSent(id, new Date('2026-12-01T00:00:00Z'))).toMatchObject({ body: 'You have 1 unread message.' })
    expect(await store.lastFinishedBefore(id, '2026-12-04')).toMatchObject({ day: '2026-12-03' })
    expect(await store.lastFinishedBefore(id, '2026-12-03')).toBeNull()
  })

  it('takes a failed day back while attempts are left (3), then leaves it', async () => {
    const store = dbRecapStore(db)
    const id = await member()
    let held = (await store.claim(claimOf(id)))!
    for (const attempt of [2, 3]) {
      await store.fail(held.id, 'gateway down', at)
      held = (await store.claim(claimOf(id)))!
      expect(held).toMatchObject({ status: 'pending', attempts: attempt })
    }
    await store.fail(held.id, 'gateway down', at)
    expect(await store.claim(claimOf(id))).toBeNull()
    expect(await store.ofDay(id, '2026-12-03')).toMatchObject({ status: 'failed', error: 'gateway down', attempts: 3 })
  })

  it('the switch: no row = no choice; the company time zone: one row', async () => {
    const store = dbRecapStore(db)
    const id = await member()
    expect(await store.memberChoices([id])).toEqual(new Map())
    await store.setMemberEnabled(id, false, at)
    expect(await store.memberChoices([id])).toEqual(new Map([[id, false]]))
    await store.setCompanyTimeZone('Europe/Berlin', id, at)
    await store.setCompanyTimeZone('America/New_York', id, at)
    expect(await store.companyTimeZone()).toBe('America/New_York')
    await sql`delete from recap_company_settings`
  })
  it('forgets a member: their switch and every recap of theirs go, nobody else\'s; a second call is a no-op', async () => {
    const store = dbRecapStore(db)
    const leaving = await member()
    const staying = await member()
    await store.setMemberEnabled(leaving, false, at)
    await store.setMemberEnabled(staying, true, at)
    await store.claim(claimOf(leaving, '2026-12-03'))
    await store.claim(claimOf(leaving, '2026-12-04'))
    await store.claim(claimOf(staying))
    expect(await store.forgetMember(leaving)).toEqual({ settings: 1, deliveries: 2 })
    expect(await store.memberChoices([leaving, staying])).toEqual(new Map([[staying, true]]))
    expect(await store.ofDay(leaving, '2026-12-03')).toBeNull()
    expect(await store.ofDay(staying, '2026-12-03')).not.toBeNull()
    expect(await store.forgetMember(leaving)).toEqual({ settings: 0, deliveries: 0 })
  })
})
