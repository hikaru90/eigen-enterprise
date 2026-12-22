import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { archiveGet } from '$lib/server/archive/service'
import { archiveBlobKey, diskArchiveStore } from '$lib/server/archive/store'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { verifyLedger } from '$lib/server/ledger/verify'
import { hostBooks, keepsBooks, type BooksDeps } from './service'

/**
 * `ctx.books` on the test database: repeated writes change nothing, writes are the person's, and only
 * a bookkeeping module may call it. Shares the ledger and archive tables with
 * archive/service.pg.spec.ts and ledger.pg.spec.ts: must not run in parallel with them.
 */
const url = process.env.DATABASE_URL?.trim()
const TABLES = ['archive_links', 'archive_renditions', 'archive_metadata_versions', 'archive_holds', 'archive_documents', 'archive_blobs', 'archive_counters', 'archive_settings', 'ledger_events']
const ME = 'business-ledger'
const ada = { id: 'u_books_spec', name: 'Ada' }
const entry = (over = {}) => ({ ledger: 'invoices' as const, id: randomUUID(), at: '2026-12-22T10:00:00.000Z', actor: ada, kind: 'finalized', subjectId: 'inv-1', payload: { number: 'RE-1' }, ...over })
const file = (text: string) => ({
  bytes: Buffer.from(text), filename: 'RE-1.pdf', mime: 'application/pdf', retentionClass: 'voucher' as const, metadata: { docType: 'invoice_out' as const }, ref: 'invoice:inv-1', receivedAt: '2026-12-22T10:00:00.000Z',
})

describe.skipIf(!url)('ctx.books (Postgres)', () => {
  let sql: postgres.Sql
  let deps: BooksDeps
  let dir: string
  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 6, onnotice: () => {} })
    dir = await mkdtemp(join(tmpdir(), 'books-pg-'))
    const archive = { db: drizzle(sql, { schema }) as unknown as AppDatabase, store: diskArchiveStore(dir, archiveBlobKey({ TENANT_MASTER_KEY: 'spec' })) }
    deps = { archive: () => archive, member: async (id) => (id === ada.id ? { name: 'Ada', admin: true } : null) }
  })
  const reset = () =>
    sql.begin(async (tx) => {
      for (const t of TABLES) await tx.unsafe(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
      await tx.unsafe(`TRUNCATE ${TABLES.join(', ')}`)
      for (const t of TABLES) await tx.unsafe(`ALTER TABLE ${t} ENABLE TRIGGER USER`)
      await tx.unsafe(`DELETE FROM ledger_heads`)
    })
  beforeEach(reset)
  afterAll(async () => {
    await reset()
    await sql.end()
    await rm(dir, { recursive: true, force: true })
  })

  it('appends an entry once, also when two send it at the same moment, and the chain holds', async () => {
    const books = hostBooks(deps)
    const one = entry()
    const got = await Promise.all([books.append(ME, one), books.append(ME, one), books.append(ME, one)])
    expect(got).toEqual([{ seq: 1 }, { seq: 1 }, { seq: 1 }])
    const settings = entry({ kind: 'settings_changed', subjectId: null })
    await expect(books.append(ME, settings)).resolves.toEqual({ seq: 2 })
    await expect(books.append(ME, settings)).resolves.toEqual({ seq: 2 })
    const events = await sql`SELECT actor, kind, payload FROM ledger_events WHERE ledger = 'invoices' ORDER BY seq`
    expect(events[0]).toEqual({ actor: { id: ada.id, kind: 'human', name: 'Ada' }, kind: 'finalized', payload: { number: 'RE-1', entry: { id: one.id, at: one.at } } })
    await expect(verifyLedger(deps.archive().db, 'invoices')).resolves.toMatchObject({ ok: true })
  })

  it('archives a file once as the person, gives it back, completes and voids it', async () => {
    const books = hostBooks(deps)
    const a = await books.put(ME, ada, file('%PDF a'))
    expect(a).toMatchObject({ existing: false, ref: 'invoice:inv-1' })
    await expect(books.put(ME, ada, { ...file('%PDF a'), ref: 'invoice:other' })).resolves.toEqual({ ...a, existing: true })
    expect(Buffer.from((await books.read(ME, a.documentId))!.bytes).toString()).toBe('%PDF a')
    await books.amend(ME, ada, a.documentId, { docType: 'invoice_out', number: 'RE-1' }, 'recorded')
    await books.void(ME, ada, a.documentId, 'wrong file')
    // A second try after a crash: nothing happens, nothing throws.
    await books.void(ME, ada, a.documentId, 'wrong file')
    await books.amend(ME, ada, a.documentId, { docType: 'invoice_out' }, 'again')
    const d = await archiveGet(deps.archive(), a.documentId)
    expect(d.document).toMatchObject({ status: 'voided', voidReason: 'wrong file', currentVersion: 2, source: { kind: 'accounting', ref: 'invoice:inv-1' } })
    await expect(books.read(ME, randomUUID())).resolves.toBeNull()
  })

  it('serves only the bookkeeping modules, and only their ledgers', async () => {
    const books = hostBooks(deps)
    await expect(books.append('crm', entry())).rejects.toThrow(/not a bookkeeping module/)
    await expect(books.put('toString', ada, file('x'))).rejects.toThrow(/not a bookkeeping module/)
    await expect(books.append(ME, entry({ ledger: 'archive' }))).rejects.toThrow(/does not write the ledger/)
    await expect(books.person(ME, ada.id)).resolves.toEqual({ ...ada, admin: true })
    await expect(books.person(ME, 'nobody')).resolves.toBeNull()
  })

  it('knows when a module holds books that must be kept', async () => {
    const { db } = deps.archive()
    await expect(keepsBooks(db, ME)).resolves.toBe(false)
    await hostBooks(deps).append(ME, entry({ kind: 'settings_changed', subjectId: null }))
    await expect(keepsBooks(db, ME)).resolves.toBe(false)
    await hostBooks(deps).append(ME, entry())
    await expect(keepsBooks(db, ME)).resolves.toBe(true)
    await expect(keepsBooks(db, 'crm')).resolves.toBe(false)
  })
})
