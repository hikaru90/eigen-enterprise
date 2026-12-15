import { randomUUID } from 'node:crypto'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import type { EmailAudienceContact, EmailAudienceCursor } from '../../../../../contracts/sdk/official/email-audience'
import { emailAudienceRead } from './audience-read'

/**
 * Email's audience read by modules (ctx.emailAudience, migration 0290) on the test database: lists
 * by name with their size, and changedSince's exact (updated_at, id) cursor — rows a microsecond
 * apart and rows of the same instant are each read exactly once across pages. Every case runs in a
 * transaction that is rolled back. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('email audience read (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })

  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    await expect(
      db.transaction(async (tx) => {
        await fn(tx as unknown as AppDatabase)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  async function list(tx: AppDatabase, name: string): Promise<string> {
    const id = randomUUID()
    await tx.execute(dsql`INSERT INTO mail_contact_lists (id, name, created_by) VALUES (${id}::uuid, ${name}, 'test')`)
    return id
  }

  async function contact(tx: AppDatabase, listId: string, email: string, updatedAt: string, id = randomUUID()): Promise<string> {
    await tx.execute(dsql`
      INSERT INTO mail_contacts (id, list_id, email, first_name, status, token, updated_at)
      VALUES (${id}::uuid, ${listId}::uuid, ${email}, 'Ada', 'subscribed', ${`t_${randomUUID()}`}, ${updatedAt}::timestamptz)`)
    return id
  }

  /** Reads every page of `limit` after `cursor` until one comes back short. */
  async function readAll(tx: AppDatabase, listIds: string[], limit: number): Promise<EmailAudienceContact[]> {
    const read = emailAudienceRead(tx)
    const out: EmailAudienceContact[] = []
    let cursor: EmailAudienceCursor | null = null
    for (let i = 0; i < 50; i++) {
      const page = await read.changedSince(listIds, cursor, limit)
      out.push(...page)
      if (page.length < limit) return out
      const last = page[page.length - 1]!
      cursor = { updatedAt: last.updatedAt, id: last.id }
    }
    throw new Error('changedSince did not settle within 50 pages')
  }

  it('lists every list by name with its number of contacts', async () => {
    await inRolledBackTx(async (tx) => {
      const b = await list(tx, `B list ${tag}`)
      const a = await list(tx, `A list ${tag}`)
      await contact(tx, b, `one.${tag}@acme.test`, '2026-12-01T10:00:00Z')
      await contact(tx, b, `two.${tag}@acme.test`, '2026-12-01T10:00:00Z')
      const lists = (await emailAudienceRead(tx).lists()).filter((l) => l.id === a || l.id === b)
      expect(lists).toEqual([
        { id: a, name: `A list ${tag}`, contacts: 0 },
        { id: b, name: `B list ${tag}`, contacts: 2 },
      ])
    })
  })

  it('pages by (updated_at, id) exactly: a microsecond apart and the same instant, each once, oldest first', async () => {
    await inRolledBackTx(async (tx) => {
      const l = await list(tx, `Audience ${tag}`)
      const other = await list(tx, `Other ${tag}`)
      const ids = [
        await contact(tx, l, `a.${tag}@acme.test`, '2026-12-01T10:00:00.123401Z'),
        await contact(tx, l, `b.${tag}@acme.test`, '2026-12-01T10:00:00.123402Z'),
        await contact(tx, l, `c.${tag}@acme.test`, '2026-12-01T10:00:00.123402Z'),
        await contact(tx, l, `d.${tag}@acme.test`, '2026-12-01T10:00:00.123402Z'),
        await contact(tx, l, `e.${tag}@acme.test`, '2026-12-01T10:00:00.124Z'),
      ]
      await contact(tx, other, `x.${tag}@acme.test`, '2026-12-01T10:00:00.123402Z')
      const [first, ...sameInstant] = [ids[0]!, ...[ids[1]!, ids[2]!, ids[3]!].sort()]
      const expected = [first, ...sameInstant, ids[4]!]
      for (const limit of [1, 2, 3, 500]) {
        const all = await readAll(tx, [l], limit)
        expect(all.map((c) => c.id)).toEqual(expected)
      }
      const [one] = await emailAudienceRead(tx).changedSince([l], null, 1)
      expect(one).toEqual({
        id: ids[0],
        listId: l,
        email: `a.${tag}@acme.test`,
        firstName: 'Ada',
        lastName: null,
        status: 'subscribed',
        updatedAt: '2026-12-01T10:00:00.123401Z',
      })
      expect((await readAll(tx, [l, other], 2)).length).toBe(6)
    })
  })

  it('a change moves a contact after the cursor', async () => {
    await inRolledBackTx(async (tx) => {
      const l = await list(tx, `Moves ${tag}`)
      const a = await contact(tx, l, `a.${tag}@acme.test`, '2026-12-01T10:00:00Z')
      await contact(tx, l, `b.${tag}@acme.test`, '2026-12-01T11:00:00Z')
      const read = emailAudienceRead(tx)
      const page = await read.changedSince([l], null, 500)
      const last = page[page.length - 1]!
      await tx.execute(dsql`UPDATE mail_contacts SET last_name = 'Lovelace', updated_at = '2026-12-01T12:00:00Z' WHERE id = ${a}::uuid`)
      const next = await read.changedSince([l], { updatedAt: last.updatedAt, id: last.id }, 500)
      expect(next.map((c) => [c.id, c.lastName])).toEqual([[a, 'Lovelace']])
    })
  })

  it('a row changed within the settle window comes on a later read, not now', async () => {
    await inRolledBackTx(async (tx) => {
      const l = await list(tx, `Settle ${tag}`)
      const old = await contact(tx, l, `old.${tag}@acme.test`, '2026-12-01T10:00:00Z')
      await tx.execute(dsql`
        INSERT INTO mail_contacts (list_id, email, first_name, status, token, updated_at)
        VALUES (${l}::uuid, ${`fresh.${tag}@acme.test`}, 'Ada', 'subscribed', ${`t_${randomUUID()}`}, now())`)
      const page = await emailAudienceRead(tx).changedSince([l], null, 500)
      expect(page.map((c) => c.id)).toEqual([old])
    })
  })

  it('no lists, unknown lists and a limit outside 1–500', async () => {
    await inRolledBackTx(async (tx) => {
      const read = emailAudienceRead(tx)
      expect(await read.changedSince([], null, 10)).toEqual([])
      expect(await read.changedSince([randomUUID(), 'not-a-uuid'], null, 10)).toEqual([])
      await expect(read.changedSince([randomUUID()], null, 0)).rejects.toThrow(RangeError)
      await expect(read.changedSince([randomUUID()], null, 501)).rejects.toThrow(RangeError)
      await expect(read.changedSince([randomUUID()], null, 1.5)).rejects.toThrow(RangeError)
      await expect(read.changedSince([randomUUID()], { updatedAt: 'yesterday', id: randomUUID() }, 10)).rejects.toThrow(TypeError)
      await expect(read.changedSince([randomUUID()], { updatedAt: '2026-12-01T10:00:00Z', id: 'x' }, 10)).rejects.toThrow(TypeError)
    })
  })
})
