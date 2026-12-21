import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { appendLedgerEvent } from './append'
import { GENESIS } from './hash'
import type { ActorSnapshot } from './types'
import { verifyLedger } from './verify'

/**
 * The ledger primitive on the test database (migration 0299): appends chain and verify, the
 * database refuses UPDATE/DELETE/TRUNCATE, parallel appends number 1..n without gaps, and a
 * tampered payload is found. The tables are append-only, so each case starts from an empty
 * ledger by truncating as superuser with the triggers switched off (the test role owns the
 * tables). The ledgers are shared names ('archive'), so this file must not run in parallel with
 * another writer of ledger_events. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()
const actor: ActorSnapshot = { id: 'u_ledger_spec', kind: 'human', name: 'Ada' }

describe.skipIf(!url)('ledger primitive (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 12, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })

  afterAll(async () => {
    await reset()
    await sql.end()
  })

  async function reset(): Promise<void> {
    await sql.begin(async (tx) => {
      await tx.unsafe('ALTER TABLE ledger_events DISABLE TRIGGER USER')
      await tx.unsafe(`TRUNCATE ledger_events`)
      await tx.unsafe('ALTER TABLE ledger_events ENABLE TRIGGER USER')
      await tx.unsafe(`DELETE FROM ledger_heads`)
    })
  }

  beforeEach(reset)

  it('appends three events in a chain that verifies', async () => {
    const a = await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'document.archived', subjectId: 'd1', payload: { n: 1 } })
    const b = await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'document.archived', subjectId: 'd2', payload: { n: 2 } })
    const c = await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'document.held', payload: { reason: 'audit 2026' } })
    expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3])
    expect(a.prevHash).toBe(GENESIS)
    expect(b.prevHash).toBe(a.hash)
    expect(c.prevHash).toBe(b.hash)
    expect(c.subjectId).toBeNull()
    expect(await verifyLedger(db, 'archive')).toEqual({ ok: true, count: 3, headSeq: 3, headHash: c.hash })
    // Another ledger is its own chain.
    expect(await verifyLedger(db, 'journal')).toEqual({ ok: true, count: 0, headSeq: 0, headHash: GENESIS })
  })

  it('appends inside a caller’s transaction and rolls back with it', async () => {
    class Rollback extends Error {}
    await expect(
      db.transaction(async (tx) => {
        await appendLedgerEvent(tx as unknown as AppDatabase, { ledger: 'archive', actor, kind: 'k', payload: {} })
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
    const e = await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'k', payload: {} })
    expect(e.seq).toBe(1)
    expect(await verifyLedger(db, 'archive')).toMatchObject({ ok: true, count: 1 })
  })

  it('refuses UPDATE, DELETE and TRUNCATE on ledger_events', async () => {
    await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'k', payload: { n: 1 } })
    await expect(sql.unsafe(`UPDATE ledger_events SET kind = 'x'`)).rejects.toThrow(/append-only/)
    await expect(sql.unsafe(`DELETE FROM ledger_events`)).rejects.toThrow(/append-only/)
    await expect(sql.unsafe(`TRUNCATE ledger_events`)).rejects.toThrow(/append-only/)
    expect(await verifyLedger(db, 'archive')).toMatchObject({ ok: true, count: 1 })
  })

  it('numbers ten parallel appends 1..10 without gaps', async () => {
    const events = await Promise.all(
      Array.from({ length: 10 }, (_, i) => appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'k', payload: { i } })),
    )
    expect(events.map((e) => e.seq).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(await verifyLedger(db, 'archive')).toMatchObject({ ok: true, count: 10, headSeq: 10 })
  })

  it('reports the first tampered event', async () => {
    for (let i = 1; i <= 4; i++) await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'k', payload: { i } })
    // What only a superuser on the box could do: switch the guard off, edit, switch it back on.
    await sql.begin(async (tx) => {
      await tx.unsafe('ALTER TABLE ledger_events DISABLE TRIGGER USER')
      await tx.unsafe(`UPDATE ledger_events SET payload = '{"i": 99}'::jsonb WHERE ledger = 'archive' AND seq = 3`)
      await tx.unsafe('ALTER TABLE ledger_events ENABLE TRIGGER USER')
    })
    const result = await verifyLedger(db, 'archive')
    expect(result).toMatchObject({ ok: false, firstBadSeq: 3, count: 2 })
  })

  it('reports a head that does not match the last event', async () => {
    await appendLedgerEvent(db, { ledger: 'archive', actor, kind: 'k', payload: {} })
    await db.execute(dsql`UPDATE ledger_heads SET seq = 5 WHERE ledger = 'archive'`)
    expect(await verifyLedger(db, 'archive')).toMatchObject({ ok: false, count: 1 })
  })
})
