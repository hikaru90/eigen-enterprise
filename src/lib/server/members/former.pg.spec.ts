import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Contribute 81f2b4a7 against the test database (DATABASE_URL; skipped
 * without it): removing a member deletes their account (access ends) and keeps
 * their name, so what they did reads "Ana Silva (former member)".
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('former members (Postgres)', () => {
  let sql: postgres.Sql
  const tag = randomUUID().slice(0, 8)
  const ana = `former-a-${tag}`
  const nameless = `former-n-${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    await sql`insert into "user" (id, name, email) values
      (${ana}, 'Ana Silva', ${`${ana}@example.test`}),
      (${nameless}, ' ', ${`${nameless}@example.test`})`
  })

  afterAll(async () => {
    await sql`delete from former_member where user_id in (${ana}, ${nameless})`
    await sql`delete from "user" where id in (${ana}, ${nameless})`
    await sql.end()
  })

  it('members.remove deletes the account and keeps the name, labelled for display', async () => {
    const { dbMemberStore } = await import('./db-store')
    const { formerMemberName, formerMemberNames } = await import('./former')
    expect(await formerMemberName(ana)).toBeNull()

    await dbMemberStore.removeMember(ana)
    await dbMemberStore.removeMember(nameless)

    expect(await sql`select id from "user" where id = ${ana}`).toHaveLength(0)
    expect(await dbMemberStore.getMember(ana)).toBeNull()
    expect(await formerMemberName(ana)).toBe('Ana Silva (former member)')
    const names = await formerMemberNames([ana, nameless, `nobody-${tag}`])
    expect(names.get(nameless)).toBe(`${nameless}@example.test (former member)`)
    expect(names.has(`nobody-${tag}`)).toBe(false)
    expect(await formerMemberNames([])).toEqual(new Map())
  })
})
