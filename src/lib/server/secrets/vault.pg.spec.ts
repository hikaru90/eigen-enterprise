import { readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql as q } from 'drizzle-orm'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { closeAppDbPool } from '$lib/server/db'
import { appDbAsyncLocal, type AppDatabase } from '$lib/server/db/context'
import { tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { liveVaultStore as store, SlugTakenError } from './vault'

/**
 * Who reaches which kept secret, against real Postgres: the queries and row security (0313, 0315). Needs
 * DATABASE_URL; one transaction, rolled back. A database without the migrations gets them inside it.
 */

const used = vi.hoisted(() => [] as unknown[])
// The time of use is noted over another connection, which cannot see this transaction.
vi.mock('$lib/server/db/auth-db', () => ({
  authDb: { update: () => ({ set: (v: unknown) => ({ where: async () => void used.push(v) }) }) },
}))

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('the secret vault (Postgres)', () => {
  let sql: postgres.Sql
  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
  })
  afterAll(async () => {
    await closeAppDbPool()
    await sql.end()
  })

  it('owner and admins reach everything, others only their own and what is shared with them', async () => {
    const db = drizzle(sql) as unknown as AppDatabase
    await expect(
      db.transaction(async (transaction) => {
        const tx = transaction as unknown as AppDatabase
        const [has] = await tx.execute(q`select 1 from information_schema.columns where table_name = 'secret_vault' and column_name = 'shared_with'`)
        if (!has) {
          for (const file of ['0313_secret_vault', '0315_secret_vault_accounts']) {
            for (const part of readFileSync(`drizzle/${file}.sql`, 'utf8').split('--> statement-breakpoint')) await tx.execute(q.raw(part))
          }
          await tx.execute(q.raw('grant select, insert, update, delete on secret_vault to eigen_app'))
        }
        for (const [id, role] of [['zz-onni', 'member'], ['zz-ada', 'member'], ['zz-boss', 'admin']]) {
          await tx.execute(q`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.invalid`}, ${role})`)
        }
        await tx.execute(q.raw('set local role eigen_app'))
        const as = async <T>(id: string, run: () => Promise<T>): Promise<T> => {
          await tx.execute(q`select set_config('app.current_user_id', ${id}, true)`)
          return tenantUserAsyncLocal.run(id, () => appDbAsyncLocal.run(tx, run))
        }
        const ours = async (id: string) => (await as(id, () => store.list(id))).filter((r) => r.userId.startsWith('zz-')).map((r) => r.slug)
        const row = (id: string, slug: string | null) => ({ id, kind: 'password' as const, sealed: 's', label: null, username: null, location: 'Gmail', slug, description: null })
        const [A, B] = ['00000000000a', '00000000000b']

        await as('zz-onni', () => store.create('zz-onni', row(A, 'gmail-onni')))
        await as('zz-ada', () => store.create('zz-ada', row(B, 'gmail-ada')))
        expect([await ours('zz-onni'), await ours('zz-ada'), (await ours('zz-boss')).sort()]).toEqual([['gmail-onni'], ['gmail-ada'], ['gmail-ada', 'gmail-onni']])

        // Row security holds it on its own, whatever a query asks.
        const raw = await as('zz-ada', () => tx.execute(q`select id from secret_vault where id = ${A}`))
        expect(raw.length).toBe(0)
        expect(await as('zz-ada', () => store.take('zz-ada', [A]))).toEqual([])
        expect(await as('zz-ada', () => store.update('zz-ada', A, { label: 'mine now' }))).toBe(false)
        expect(await as('zz-ada', () => store.share('zz-ada', A, { add: ['zz-ada'], remove: [] }))).toBe(false)

        expect(await as('zz-onni', () => store.share('zz-onni', A, { add: ['zz-ada'], remove: [] }))).toBe(true)
        expect(await as('zz-ada', () => store.take('zz-ada', [A]))).toEqual([{ id: A, userId: 'zz-onni', sealed: 's' }])
        expect(used).toHaveLength(1)
        // Shared is to use, not to read, change, share on or delete.
        expect(await as('zz-ada', () => store.read('zz-ada', A))).toBeNull()
        expect(await as('zz-boss', () => store.read('zz-boss', A))).toEqual({ userId: 'zz-onni', sealed: 's' })
        expect(await as('zz-ada', () => store.update('zz-ada', A, { label: 'x' }))).toBe(false)
        expect((await as('zz-ada', () => tx.execute(q`update secret_vault set label = 'x' where id = ${A} returning id`))).length).toBe(0)
        expect(await as('zz-ada', () => store.remove('zz-ada', A))).toBe(false)

        expect(await as('zz-boss', () => store.update('zz-boss', A, { username: 'onni@example.com' }))).toBe(true)
        expect(await as('zz-boss', () => store.share('zz-boss', A, { add: [], remove: ['zz-ada'] }))).toBe(true)
        expect(await ours('zz-ada')).toEqual(['gmail-ada'])
        expect(await as('zz-boss', () => store.remove('zz-boss', B))).toBe(true)

        // Last: the refused write ends the transaction.
        await expect(as('zz-onni', () => store.create('zz-onni', row(B, 'gmail-onni')))).rejects.toBeInstanceOf(SlugTakenError)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })
})
