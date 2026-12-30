import { readFileSync } from 'node:fs'
import { sql as q } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeAppDbPool } from '$lib/server/db'
import { appDbAsyncLocal, type AppDatabase } from '$lib/server/db/context'
import { tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { companySkillsToOwner, liveSkillStore as store, type NewSkill } from './store'

/**
 * Who reads and changes which skill, against real Postgres: the queries and row security (0316). Needs
 * DATABASE_URL; one transaction, rolled back. A database without the migration gets it inside it.
 */
const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('the skills (Postgres)', () => {
  let sql: postgres.Sql
  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
  })
  afterAll(async () => {
    await closeAppDbPool()
    await sql.end()
  })

  it('own, suggested, the company’s: each to whom it belongs', async () => {
    const db = drizzle(sql) as unknown as AppDatabase
    await expect(
      db.transaction(async (transaction) => {
        const tx = transaction as unknown as AppDatabase
        const [has] = await tx.execute(q`select 1 from information_schema.tables where table_name = 'skill'`)
        if (!has) {
          for (const part of readFileSync('drizzle/0316_skills.sql', 'utf8').split('--> statement-breakpoint')) await tx.execute(q.raw(part))
          await tx.execute(q.raw('grant select, insert, update, delete on skill to eigen_app'))
        }
        for (const [id, role] of [['zz-onni', 'member'], ['zz-ada', 'member'], ['zz-boss', 'admin']]) {
          await tx.execute(q`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.invalid`}, ${role})`)
        }
        await tx.execute(q.raw('set local role eigen_app'))
        const as = async <T>(id: string, run: () => Promise<T>): Promise<T> => {
          await tx.execute(q`select set_config('app.current_user_id', ${id}, true)`)
          return tenantUserAsyncLocal.run(id, () => appDbAsyncLocal.run(tx, run))
        }
        const seen = async (id: string) => (await as(id, () => store.list(id))).filter((s) => s.userId.startsWith('zz-')).map((s) => `${s.name}:${s.audience}`)
        const skill = (name: string): NewSkill => ({ name, whenToUse: 'w', instructions: 'i', files: [{ path: 'a.md', text: 'a' }], alwaysUse: false, sourceUrl: null, license: null, enabled: true, review: false })

        const id = await as('zz-onni', () => store.create('zz-onni', skill('Posts')))
        expect([await seen('zz-onni'), await seen('zz-ada'), await seen('zz-boss')]).toEqual([['Posts:private'], [], []])
        // Somebody's own is nobody else's, not even an admin's; row security holds it on its own.
        for (const other of ['zz-ada', 'zz-boss']) {
          expect(await as(other, () => store.get(other, id))).toBeNull()
          expect(await as(other, () => store.change(other, id, { name: 'x' }))).toBe(false)
          expect((await as(other, () => tx.execute(q`update skill set name = 'x' where id = ${id} returning id`))).length).toBe(0)
          expect((await as(other, () => tx.execute(q`delete from skill where id = ${id} returning id`))).length).toBe(0)
        }

        // Suggested: the admin reads it and decides, colleagues still do not see it.
        expect(await as('zz-onni', () => store.setAudience('zz-onni', id, 'proposed'))).toBe(true)
        expect([await seen('zz-ada'), await seen('zz-boss')]).toEqual([[], ['Posts:proposed']])
        expect(await as('zz-boss', () => store.remove('zz-boss', id))).toBe(false)
        expect(await as('zz-boss', () => store.setAudience('zz-boss', id, 'company'))).toBe(true)
        expect(await seen('zz-ada')).toEqual(['Posts:company'])

        // The company's: everyone reads it, only an admin changes it, not even its author.
        for (const member of ['zz-onni', 'zz-ada']) {
          expect((await as(member, () => store.get(member, id)))?.files).toEqual([{ path: 'a.md', text: 'a' }])
          expect(await as(member, () => store.change(member, id, { instructions: 'x' }))).toBe(false)
          expect((await as(member, () => tx.execute(q`update skill set name = 'x' where id = ${id} returning id`))).length).toBe(0)
          expect(await as(member, () => store.remove(member, id))).toBe(false)
        }
        expect(await as('zz-boss', () => store.change('zz-boss', id, { alwaysUse: true }))).toBe(true)

        // Its author leaves: the company keeps it, their own goes with the account.
        await as('zz-onni', () => store.create('zz-onni', skill('Notes')))
        await tx.execute(q`savepoint leaving`)
        await tx.execute(q.raw('reset role'))
        await tx.execute(q`update "user" set role = 'admin' where role = 'owner'`)
        await tx.execute(q`update "user" set role = 'owner' where id = 'zz-boss'`)
        await companySkillsToOwner(tx, 'zz-onni')
        await tx.execute(q`delete from "user" where id = 'zz-onni'`)
        const kept = await tx.execute(q`select name, user_id from skill where user_id like 'zz-%'`)
        expect([...kept]).toEqual([{ name: 'Posts', user_id: 'zz-boss' }])
        await tx.execute(q`rollback to savepoint leaving`)

        // An admin's own goes to the company and back.
        const own = await as('zz-boss', () => store.create('zz-boss', skill('Mails')))
        expect(await as('zz-boss', () => store.setAudience('zz-boss', own, 'company'))).toBe(true)
        expect(await as('zz-boss', () => store.setAudience('zz-boss', own, 'private'))).toBe(true)
        expect(await seen('zz-ada')).toEqual(['Posts:company'])
        expect(await as('zz-boss', () => store.remove('zz-boss', id))).toBe(true)
        expect(await seen('zz-onni')).toEqual(['Notes:private'])
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })

  it('a member cannot put one before the whole company by itself', async () => {
    const db = drizzle(sql) as unknown as AppDatabase
    await expect(
      db.transaction(async (transaction) => {
        const tx = transaction as unknown as AppDatabase
        const [has] = await tx.execute(q`select 1 from information_schema.tables where table_name = 'skill'`)
        if (!has) {
          for (const part of readFileSync('drizzle/0316_skills.sql', 'utf8').split('--> statement-breakpoint')) await tx.execute(q.raw(part))
          await tx.execute(q.raw('grant select, insert, update, delete on skill to eigen_app'))
        }
        await tx.execute(q`insert into "user" (id, name, email, role) values ('zz-onni', 'o', 'zz-onni@example.invalid', 'member')`)
        await tx.execute(q.raw('set local role eigen_app'))
        await tx.execute(q`select set_config('app.current_user_id', 'zz-onni', true)`)
        await tx.execute(q`insert into skill (user_id, name, when_to_use, instructions) values ('zz-onni', 'n', 'w', 'i')`)
        await tx.execute(q`update skill set audience = 'company' where user_id = 'zz-onni'`)
      }),
    ).rejects.toMatchObject({ cause: { message: expect.stringContaining('row-level security') } })
  })
})
