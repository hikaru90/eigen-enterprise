import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'

// Sealing is covered by tenant-encryption.spec.ts; here a visible stand-in proves which rows carry a title.
vi.mock('$lib/server/crypto/tenant-encryption', () => ({
  encryptCompanyValueVia: async (_db: unknown, i: { userId: string; plaintext: string }) => `sealed:${i.userId}:${i.plaintext}`,
  decryptCompanyValueVia: async (_db: unknown, i: { userId: string; ciphertext: string }) => {
    const prefix = `sealed:${i.userId}:`
    if (!i.ciphertext.startsWith(prefix)) throw new Error('wrong AAD')
    return i.ciphertext.slice(prefix.length)
  },
}))

const { applaud, closureCounts, listClosures, recordClosure, removeClosure, unapplaud, ClosureError } = await import('./closures')

/** task_closure / task_applause against the test DB (migration 0257, DATABASE_URL); skipped without it. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('task closures (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const ana = `pg-closure-ana-${randomUUID()}`
  const ben = `pg-closure-ben-${randomUUID()}`
  const since = new Date('2030-01-01T00:00:00Z')
  const at = (min: number) => new Date(since.getTime() + min * 60_000)

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
  })
  afterAll(async () => {
    await sql`delete from task_closure where principal_id in (${ana}, ${ben})`
    await sql.end()
  })

  it('records, lists without private titles, applauds, counts, and removes on reopen', async () => {
    const shared = randomUUID()
    const priv = randomUUID()
    await recordClosure(db, { principalId: ana, taskStore: 'assigned', taskRef: shared, closedAt: at(1), projectEntityId: null, shared: true, title: 'Ship the deck' })
    await recordClosure(db, { principalId: ana, taskStore: 'thought', taskRef: priv, closedAt: at(2), projectEntityId: null, shared: false, title: 'Secret thing' })
    // A second completion of the same task keeps the first.
    await recordClosure(db, { principalId: ana, taskStore: 'thought', taskRef: priv, closedAt: at(3), projectEntityId: null, shared: false, title: null })

    const stored = await sql`select title_encrypted from task_closure where task_ref = ${priv}`
    expect(stored).toEqual([{ title_encrypted: null }])

    const mine = (await listClosures(db, ben, { since, limit: 10 })).filter((c) => c.principal.id === ana)
    expect(mine.map((c) => [c.shared, c.title, c.closedAt])).toEqual([
      [false, null, at(2).toISOString()],
      [true, 'Ship the deck', at(1).toISOString()],
    ])

    const notices: Array<[string, string]> = []
    const deps = {
      db,
      notify: async (u: string, n: { title: string }) => void notices.push([u, n.title]),
      localeOf: async () => 'en' as const,
      nameOf: async () => 'Ben',
    }
    const sharedId = mine[1]!.id
    const privId = mine[0]!.id
    expect(await applaud(deps, ben, sharedId)).toEqual({ applause: 1 })
    expect(await applaud(deps, ben, sharedId)).toEqual({ applause: 1 })
    await applaud(deps, ben, privId)
    expect(notices).toEqual([
      [ana, 'Ben applauded “Ship the deck”'],
      [ana, 'Ben applauded a private task'],
    ])
    await expect(applaud(deps, ana, sharedId)).rejects.toBeInstanceOf(ClosureError)

    const after = (await listClosures(db, ben, { since, limit: 10 })).find((c) => c.id === sharedId)!
    expect([after.applause, after.applaudedByMe]).toEqual([1, true])
    expect((await listClosures(db, ben, { since, before: at(2), limit: 10 })).map((c) => c.id)).toContain(sharedId)
    expect((await listClosures(db, ben, { since, before: at(2), limit: 10 })).map((c) => c.id)).not.toContain(privId)

    expect((await closureCounts(db, { since })).find((c) => c.principalId === ana)).toEqual({ principalId: ana, closed: 2, applauseReceived: 2 })

    expect(await unapplaud(db, ben, sharedId)).toEqual({ applause: 0 })
    await removeClosure(db, 'thought', priv)
    expect((await closureCounts(db, { since })).find((c) => c.principalId === ana)).toEqual({ principalId: ana, closed: 1, applauseReceived: 0 })
    await expect(unapplaud(db, ben, privId)).rejects.toBeInstanceOf(ClosureError)
  })

  it('refuses a shared closure without its title', async () => {
    await expect(
      recordClosure(db, { principalId: ben, taskStore: 'agent', taskRef: randomUUID(), closedAt: at(5), projectEntityId: null, shared: true, title: ' ' }),
    ).rejects.toThrow(/needs its title/)
  })
})
