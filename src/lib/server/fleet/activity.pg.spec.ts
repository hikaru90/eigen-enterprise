import { readFileSync } from 'node:fs'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { activityV1 } from '../../../../ee/src/fleet/protocol'
import { addServerErrors, pruneUsageSignals, readActivity, writeActivityDay, writeSignIn } from './activity'

/**
 * The usage counts on the test database (migration 0306, applied inside each rolled-back transaction, so the shared
 * test database's migration state is never touched). Needs DATABASE_URL.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('usage signals (Postgres)', () => {
  let sql: postgres.Sql
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const ada = `us_ada_${tag}`
  const bea = `us_bea_${tag}`
  const bot = `us_bot_${tag}`
  const harness = `us_harness_${tag}`

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
    // As in the app: Drizzle on the same client switches off its Date conversion.
    drizzle(sql)
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: postgres.TransactionSql) => Promise<void>): Promise<void> {
    await expect(
      sql.begin(async (tx) => {
        for (const chunk of readFileSync(path.resolve('drizzle/0306_usage_signals.sql'), 'utf8').split('--> statement-breakpoint')) await tx.unsafe(chunk)
        // Only this case's rows count: the shared test database may hold others.
        await tx`DELETE FROM member_sign_ins`
        await tx`DELETE FROM member_activity_days`
        await tx`DELETE FROM server_error_days`
        for (const [id, kind, accountKind] of [
          [ada, 'human', 'production'],
          [bea, 'human', 'production'],
          [bot, 'coworker', 'production'],
          [harness, 'human', 'harness'],
        ]) {
          await tx`INSERT INTO "user" (id, name, email, kind, account_kind) VALUES (${id!}, ${id!}, ${`${id}@example.test`}, ${kind!}, ${accountKind!})`
        }
        await fn(tx)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const NOW = new Date('2031-03-10T12:00:00Z')

  it('counts distinct human production members only, per window and per UTC day; Contract A parses it', async () => {
    await inRolledBackTx(async (tx) => {
      await writeActivityDay(tx, ada, '2031-03-10', new Date('2031-03-10T09:00:00Z'))
      await writeActivityDay(tx, ada, '2031-03-10', new Date('2031-03-10T11:00:00Z'))
      await writeActivityDay(tx, ada, '2031-03-05', new Date('2031-03-05T10:00:00Z'))
      await writeActivityDay(tx, bea, '2031-03-06', new Date('2031-03-06T10:00:00Z'))
      await writeActivityDay(tx, bea, '2031-02-20', new Date('2031-02-20T10:00:00Z'))
      // Never counted: an AI co-worker and a test-harness account.
      await writeActivityDay(tx, bot, '2031-03-10', new Date('2031-03-10T10:00:00Z'))
      await writeActivityDay(tx, harness, '2031-03-10', new Date('2031-03-10T10:00:00Z'))
      await writeSignIn(tx, ada, new Date('2031-03-10T08:59:00Z'))
      await writeSignIn(tx, ada, new Date('2031-03-09T23:30:00Z'))
      await writeSignIn(tx, bea, new Date('2031-03-06T09:00:00Z'))
      await writeSignIn(tx, bot, new Date('2031-03-10T11:59:00Z'))
      await writeSignIn(tx, harness, new Date('2031-03-10T11:59:00Z'))
      await addServerErrors(tx, '2031-03-08', 2)
      await addServerErrors(tx, '2031-03-08', 3)

      const a = await readActivity(tx, NOW)
      expect(a).toMatchObject({
        activePeople1d: 1,
        activePeople7d: 2,
        activePeople30d: 2,
        lastSignInAt: '2031-03-10T08:59:00.000Z',
        signInsByDay: [
          { day: '2031-03-06', count: 1 },
          { day: '2031-03-09', count: 1 },
          { day: '2031-03-10', count: 1 },
        ],
        activeByDay: [
          { day: '2031-02-20', count: 1 },
          { day: '2031-03-05', count: 1 },
          { day: '2031-03-06', count: 1 },
          { day: '2031-03-10', count: 1 },
        ],
        errorsByDay: [{ day: '2031-03-08', count: 5 }],
      })
      expect(a.storage.databaseBytes).toBeGreaterThan(0)
      expect(activityV1.parse({ ...a, restartsByDay: [] })).toBeTruthy()
      // last_at only moves forward.
      const [row] = await tx<Array<{ first_at: Date; last_at: Date }>>`SELECT first_at, last_at FROM member_activity_days WHERE user_id = ${ada} AND day = '2031-03-10'`
      expect(new Date(row!.first_at).toISOString()).toBe('2031-03-10T09:00:00.000Z')
      expect(new Date(row!.last_at).toISOString()).toBe('2031-03-10T11:00:00.000Z')
    })
  })

  it('prunes the rows older than the retention', async () => {
    await inRolledBackTx(async (tx) => {
      await writeActivityDay(tx, ada, '2031-01-01', new Date('2031-01-01T10:00:00Z'))
      await writeSignIn(tx, ada, new Date('2031-01-01T10:00:00Z'))
      await addServerErrors(tx, '2031-01-01', 1)
      await writeActivityDay(tx, ada, '2031-03-01', new Date('2031-03-01T10:00:00Z'))
      await pruneUsageSignals(tx, NOW)
      const [n] = await tx<Array<{ a: string; s: string; e: string }>>`
        SELECT (SELECT count(*) FROM member_activity_days)::text AS a, (SELECT count(*) FROM member_sign_ins)::text AS s, (SELECT count(*) FROM server_error_days)::text AS e`
      expect(n).toEqual({ a: '1', s: '0', e: '0' })
    })
  })
})
