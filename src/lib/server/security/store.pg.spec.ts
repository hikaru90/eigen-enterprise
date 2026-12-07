import type { CheckResult } from './checks'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db'
import * as schema from '$lib/server/db/security.schema'
import { dbSecurityStore, type SecurityStore } from './store'
import { daysAgo, NOW } from './test-fixtures'

/** The store on the test database (migration 0253); every case is rolled back. */
const url = process.env.DATABASE_URL?.trim()
const sql = url ? postgres(url, { max: 1, prepare: false, onnotice: () => {} }) : null
afterAll(async () => {
  await sql?.end()
})

class Rollback extends Error {}
async function rolledBack(fn: (store: SecurityStore) => Promise<void>) {
  const db = drizzle(sql!, { schema })
  await expect(
    db.transaction(async (tx) => {
      await tx.delete(schema.securityCheck)
      await tx.delete(schema.securityHistory)
      await tx.update(schema.securityRun).set({ runningSince: null, finishedAt: null })
      await fn(dbSecurityStore(() => tx as unknown as AppDatabase))
      throw new Rollback()
    }),
  ).rejects.toBeInstanceOf(Rollback)
}
const open = (status: 'critical' | 'attention' = 'critical'): CheckResult => ({ id: 'console_https', status, code: 'found', params: { n: 1 }, items: [{ key: 'k', label: 'K' }] })

describe.skipIf(!sql)('security store (Postgres)', () => {
  it('one run at a time, the daily one a day after the last; a dead run’s lease ends', () =>
    rolledBack(async (s) => {
      const due = daysAgo(1)
      expect(await s.claimRun(NOW, due)).toBe(true)
      expect(await s.claimRun(NOW)).toBe(false)
      await s.saveRun([], NOW)
      expect(await s.claimRun(NOW, due)).toBe(false)
      expect(await s.claimRun(NOW)).toBe(true)
      expect(await s.claimRun(new Date(NOW.getTime() + 11 * 60_000))).toBe(true)
      await s.releaseRun()
      expect(await s.claimRun(NOW)).toBe(true)
    }))

  it('saves results, announces once, and records what appeared and left', () =>
    rolledBack(async (s) => {
      expect((await s.saveRun([open()], daysAgo(2))).map((c) => c.checkId)).toEqual(['console_https'])
      expect(await s.saveRun([open()], daysAgo(1))).toEqual([])
      const read = await s.read()
      expect(read.checks[0]).toMatchObject({ params: { n: 1 }, items: [{ key: 'k', label: 'K' }], openSince: daysAgo(2), notifiedKeys: ['found'] })
      expect(await s.announced()).toHaveLength(1)
      // The check no longer applies to this install.
      await s.saveRun([], NOW)
      const after = await s.read()
      expect(after.checks).toEqual([])
      expect(after.finishedAt).toEqual(NOW)
      expect(after.history.map((h) => h.event)).toEqual(['resolved', 'appeared'])
    }))

  it('accepts only an open finding, once, and takes it back once', () =>
    rolledBack(async (s) => {
      expect(await s.accept('console_https', 'ana', 'why', NOW)).toBe(false)
      await s.saveRun([open()], daysAgo(1))
      expect(await s.accept('console_https', 'ana', 'why', NOW)).toBe(true)
      expect(await s.accept('console_https', 'ben', 'why', NOW)).toBe(false)
      expect(await s.announced()).toEqual([])
      expect((await s.read()).history[0]).toMatchObject({ event: 'accepted', byUser: 'ana', note: 'why' })
      expect(await s.undoAccept('console_https', 'ben', NOW)).toBe(true)
      expect(await s.undoAccept('console_https', 'ben', NOW)).toBe(false)
      await s.saveRun([{ ...open(), status: 'unknown', code: 'unknown', items: [] }], NOW)
      expect(await s.accept('console_https', 'ana', 'why', NOW)).toBe(false)
    }))
})
