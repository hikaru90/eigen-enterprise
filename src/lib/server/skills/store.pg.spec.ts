import { readFileSync } from 'node:fs'
import { sql as q } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeAppDbPool } from '$lib/server/db'
import { appDbAsyncLocal, type AppDatabase } from '$lib/server/db/context'
import { tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { adoptOne, liveLearnedSkills as learned } from './learned'
import { companySkillsToOwner, liveSkillStore as store, type NewSkill } from './store'

/**
 * Who reads and changes which skill, against real Postgres: the queries and row security (0316, 0317). Needs
 * DATABASE_URL; one transaction, rolled back. A database without the migration gets it inside it.
 */
const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

async function migrated(tx: AppDatabase): Promise<void> {
  for (const [table, file] of [['skill', '0316_skills'], ['skill_version', '0317_learned_skills']]) {
    const [has] = await tx.execute(q`select 1 from information_schema.tables where table_name = ${table}`)
    if (has) continue
    for (const part of readFileSync(`drizzle/${file}.sql`, 'utf8').split('--> statement-breakpoint')) await tx.execute(q.raw(part))
    await tx.execute(q.raw(`grant select, insert, update, delete on ${table} to eigen_app`))
  }
}
/** Runs as one person (or co-worker) inside `tx`, as a request does. */
const asIn = (tx: AppDatabase) => async <T>(id: string, run: () => Promise<T>): Promise<T> => {
  await tx.execute(q`select set_config('app.current_user_id', ${id}, true)`)
  return tenantUserAsyncLocal.run(id, () => appDbAsyncLocal.run(tx, run))
}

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
        await migrated(tx)
        for (const [id, role] of [['zz-onni', 'member'], ['zz-ada', 'member'], ['zz-boss', 'admin']]) {
          await tx.execute(q`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.invalid`}, ${role})`)
        }
        await tx.execute(q.raw('set local role eigen_app'))
        const as = asIn(tx)
        const seen = async (id: string) => (await as(id, () => store.list(id))).filter((s) => s.userId.startsWith('zz-')).map((s) => `${s.name}:${s.audience}`)
        const skill = (name: string): NewSkill => ({ name, whenToUse: 'w', instructions: 'i', files: [{ path: 'a.md', text: 'a' }], alwaysUse: false, sourceUrl: null, license: null, enabled: true, review: false, writtenBy: 'person' })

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
        await migrated(tx)
        await tx.execute(q`insert into "user" (id, name, email, role) values ('zz-onni', 'o', 'zz-onni@example.invalid', 'member')`)
        await tx.execute(q.raw('set local role eigen_app'))
        await tx.execute(q`select set_config('app.current_user_id', 'zz-onni', true)`)
        await tx.execute(q`insert into skill (user_id, name, when_to_use, instructions) values ('zz-onni', 'n', 'w', 'i')`)
        await tx.execute(q`update skill set audience = 'company' where user_id = 'zz-onni'`)
      }),
    ).rejects.toMatchObject({ cause: { message: expect.stringContaining('row-level security') } })
  })

  it('a changed text keeps the one before it; what somebody wrote for themself stays theirs after sharing', async () => {
    const db = drizzle(sql) as unknown as AppDatabase
    await expect(
      db.transaction(async (transaction) => {
        const tx = transaction as unknown as AppDatabase
        await migrated(tx)
        for (const [id, role] of [['zz-onni', 'member'], ['zz-ada', 'member'], ['zz-boss', 'admin']]) {
          await tx.execute(q`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.invalid`}, ${role})`)
        }
        await tx.execute(q.raw('set local role eigen_app'))
        const as = asIn(tx)
        const numbers = async (viewer: string, id: string) => (await as(viewer, () => store.versions(viewer, id))).map((v) => v.number)
        const id = await as('zz-onni', () =>
          store.create('zz-onni', { name: 'n', whenToUse: 'w', instructions: 'draft for me', files: [], alwaysUse: false, sourceUrl: null, license: null, enabled: true, review: false, writtenBy: 'assistant' }),
        )
        await as('zz-onni', () => store.change('zz-onni', id, { instructions: 'for all', writtenBy: 'person' }))
        // Only a new text is a version: not a switch, not the same words again.
        await as('zz-onni', () => store.change('zz-onni', id, { instructions: 'for all', alwaysUse: true }))
        expect(await as('zz-onni', () => store.get('zz-onni', id))).toMatchObject({ version: 2, instructions: 'for all', writtenBy: 'person', alwaysUse: true })
        expect(await as('zz-onni', () => store.versions('zz-onni', id))).toMatchObject([{ number: 1, instructions: 'draft for me', writtenBy: 'assistant' }])

        await as('zz-boss', () => store.setAudience('zz-boss', id, 'company')).then((ok) => expect(ok).toBe(false))
        await as('zz-onni', () => store.setAudience('zz-onni', id, 'proposed'))
        await as('zz-boss', () => store.setAudience('zz-boss', id, 'company'))
        await as('zz-boss', () => store.change('zz-boss', id, { instructions: 'better' }))
        expect([await numbers('zz-onni', id), await numbers('zz-boss', id), await numbers('zz-ada', id)]).toEqual([[2, 1], [2], [2]])
        // Row security holds it without the query's own rule.
        expect(await as('zz-boss', () => tx.execute(q`select number from skill_version where skill_id = ${id} and number = 1`))).toHaveLength(0)

        // Its author leaves: the owner gets the skill, not the words from before it was shared.
        await tx.execute(q.raw('reset role'))
        await companySkillsToOwner(tx, 'zz-onni')
        expect([...(await tx.execute(q`select number from skill_version where skill_id = ${id}`))]).toEqual([{ number: 2 }])
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })

  it('a co-worker adds and improves learned ones, always unread; a person’s words and a switched-off one stay', async () => {
    const db = drizzle(sql) as unknown as AppDatabase
    await expect(
      db.transaction(async (transaction) => {
        const tx = transaction as unknown as AppDatabase
        await migrated(tx)
        for (const [id, role, kind] of [['zz-ada', 'member', 'human'], ['zz-boss', 'admin', 'human'], ['zz-mia', 'member', 'coworker']]) {
          await tx.execute(q`insert into "user" (id, name, email, role, kind) values (${id}, ${id}, ${`${id}@example.invalid`}, ${role}, ${kind})`)
        }
        await tx.execute(q.raw('set local role eigen_app'))
        const as = asIn(tx)
        const text = (instructions: string) => ({ name: 'Offers', whenToUse: 'A customer asks for a price.', instructions })
        const row = (id: string) => as('zz-ada', () => store.get('zz-ada', id))

        const id = await as('zz-mia', () => learned.add('zz-mia', text('one')))
        expect(await row(id)).toMatchObject({ learned: true, audience: 'company', coworkersOnly: true, enabled: false, review: true, writtenBy: 'coworker', version: 1 })
        expect(await as('zz-mia', () => learned.improve('zz-mia', id, 1, text('two')))).toBe(true)
        // Somebody was faster.
        expect(await as('zz-mia', () => learned.improve('zz-mia', id, 1, text('late')))).toBe(false)

        // The admin has read it: everybody's. A better text from a co-worker is unread again.
        await as('zz-boss', () => store.change('zz-boss', id, { enabled: true, review: false, coworkersOnly: false }))
        expect(await as('zz-mia', () => learned.improve('zz-mia', id, 2, text('three')))).toBe(true)
        expect(await row(id)).toMatchObject({ enabled: false, coworkersOnly: true, review: true, version: 3 })
        expect((await as('zz-ada', () => store.versions('zz-ada', id))).map((v) => v.instructions)).toEqual(['two', 'one'])

        // Switched off, or in a person's words: left alone, and still listed so that it is not learned again.
        await as('zz-boss', () => store.change('zz-boss', id, { coworkersOnly: false }))
        expect(await as('zz-mia', () => learned.improve('zz-mia', id, 3, text('x')))).toBe(false)
        await as('zz-boss', () => store.change('zz-boss', id, { instructions: 'mine', enabled: true, review: false, writtenBy: 'person' }))
        expect(await as('zz-mia', () => learned.improve('zz-mia', id, 4, text('x')))).toBe(false)
        expect((await as('zz-mia', () => learned.list('zz-mia'))).filter((s) => s.id === id)).toMatchObject([{ version: 4, mayImprove: false }])
        expect((await as('zz-mia', () => tx.execute(q`update skill set name = 'x' where id = ${id} returning id`))).length).toBe(0)

        // A person cannot do it through this door, and a co-worker cannot switch one on.
        for (const [who, on] of [['zz-ada', false], ['zz-mia', true]] as const) {
          await tx.execute(q`savepoint refused`)
          await expect(
            as(who, () =>
              tx.execute(q`insert into skill (user_id, name, when_to_use, instructions, audience, learned, coworkers_only, enabled, review, written_by)
                values (${who}, 'n', 'w', 'i', 'company', true, ${!on}, ${on}, ${!on}, 'coworker')`),
            ),
          ).rejects.toMatchObject({ cause: { message: expect.stringContaining('row-level security') } })
          await tx.execute(q`rollback to savepoint refused`)
        }

        // Procedures from before keep their id, versions and state; taken over twice they are there once.
        const at = (day: number) => new Date(Date.UTC(2026, 11, day))
        const version = (number: number, byPerson: boolean) => ({ ...text(`v${number}`), number, byPerson, createdAt: at(number) })
        const old = [
          { id: '00000000-0000-4000-8000-0000000000a1', enabled: true, versions: [version(2, false), version(1, false)] },
          { id: '00000000-0000-4000-8000-0000000000a2', enabled: true, versions: [version(1, false), version(2, true)] },
          { id: '00000000-0000-4000-8000-0000000000a3', enabled: false, versions: [version(1, false)] },
        ]
        await as('zz-boss', async () => {
          for (const p of [...old, ...old]) await adoptOne(tx, 'zz-boss', p)
        })
        expect(await row(old[0]!.id)).toMatchObject({ instructions: 'v2', version: 2, coworkersOnly: true, enabled: false, review: true, updatedAt: at(2) })
        expect(await row(old[1]!.id)).toMatchObject({ coworkersOnly: false, enabled: true, review: false, writtenBy: 'person' })
        expect(await row(old[2]!.id)).toMatchObject({ coworkersOnly: false, enabled: false, review: true })
        expect(await as('zz-ada', () => store.versions('zz-ada', old[0]!.id))).toMatchObject([{ number: 1, instructions: 'v1', replacedAt: at(2) }])
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })
})
