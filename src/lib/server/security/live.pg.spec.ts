import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('$app/environment', () => ({ building: false, dev: false, browser: false }))

/** Who has which way in, when they were last here, and the keys' dates, on the test database. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('security sources (Postgres)', () => {
  const tag = randomUUID().slice(0, 8)
  const ana = `sec_ana_${tag}`
  const bot = `sec_bot_${tag}`
  let sql: postgres.Sql

  beforeAll(async () => {
    sql = postgres(url!, { max: 1, prepare: false })
    await sql`insert into "user" (id, name, email, role, kind) values (${ana}, 'Ana', ${`${ana}@example.test`}, 'admin', 'human'), (${bot}, 'Bot', ${`${bot}@example.test`}, 'member', 'coworker')`
    await sql`insert into passkey (id, public_key, user_id, credential_id, device_type) values (${ana}, 'pk', ${ana}, ${ana}, 'singleDevice')`
    await sql`insert into user_backup_email (user_id, email) values (${ana}, 'unverified@example.test')`
    for (const [i, at] of ['2026-01-02T00:00:00Z', '2026-03-04T05:06:07Z'].entries()) {
      await sql`insert into session (id, token, user_id, expires_at, updated_at) values (${ana + i}, ${ana + i}, ${ana}, '2027-01-01', ${at}::text::timestamp)`
    }
    await sql`insert into user_api_key (user_id, name, key_prefix, key_hash, is_active) values (${ana}, 'laptop', 'eigen_secretprefix', 'secrethash', true), (${ana}, 'gone', 'p', 'h', false)`
  })
  afterAll(async () => {
    await sql`delete from "user" where id in (${ana}, ${bot})`
    await sql.end()
  })

  it('people without the AI co-workers, with their newest sign-in refresh', async () => {
    const { liveSecuritySources } = await import('./live')
    const people = await liveSecuritySources(new Date()).people()
    expect(people.find((p) => p.id === ana)).toMatchObject({ name: 'Ana', role: 'admin', hasPasskey: true, hasBackupEmail: false, lastSeenAt: new Date('2026-03-04T05:06:07Z') })
    expect(people.some((p) => p.id === bot)).toBe(false)
  })

  it('everyone’s active keys by name and date, without anything of the key itself', async () => {
    const { liveSecuritySources } = await import('./live')
    const keys = (await liveSecuritySources(new Date()).keys()).filter((k) => k.userId === ana)
    expect(keys).toEqual([{ id: expect.any(String), name: 'laptop', userId: ana, mcp: true, createdAt: expect.any(Date), lastUsedAt: null }])
  })
})
