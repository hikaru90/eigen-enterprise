import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Contribute 979cad5c against the test database (DATABASE_URL; skipped
 * without it): the backup address row (user_backup_email, 0217), found by the
 * account's main address, gone with the account.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('backup email (Postgres)', () => {
  let sql: postgres.Sql
  const tag = randomUUID().slice(0, 8)
  const ana = `backup-a-${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    await sql`insert into "user" (id, name, email) values (${ana}, 'Ana', ${`${ana}@example.test`})`
  })

  afterAll(async () => {
    await sql`delete from "user" where id = ${ana}`
    await sql.end()
  })

  it('sets, confirms and finds the backup address by the main one; the row goes with the account', async () => {
    const { backupEmailDeps } = await import('./backup-email-live')
    const { backupAddressFor, setBackupEmail, verifyBackupEmail } = await import('./backup-email')
    const sent: string[] = []
    const d = { ...(await backupEmailDeps()), send: async (m: { to: string }) => void sent.push(m.to), newCode: () => '424242' }

    await setBackupEmail(d, ana, `ana-${tag}@private.test`)
    expect(sent).toEqual([`ana-${tag}@private.test`])
    expect(await backupAddressFor(d, `${ana}@example.test`)).toBeNull()
    await verifyBackupEmail(d, ana, '424242')
    expect(await backupAddressFor(d, `${ana.toUpperCase()}@EXAMPLE.test`)).toBe(`ana-${tag}@private.test`)
    const [row] = await sql`select code_hash, verified_at from user_backup_email where user_id = ${ana}`
    expect(row).toMatchObject({ code_hash: null })
    expect(row!.verified_at).not.toBeNull()

    await sql`delete from "user" where id = ${ana}`
    expect(await sql`select 1 from user_backup_email where user_id = ${ana}`).toHaveLength(0)
  })
})
