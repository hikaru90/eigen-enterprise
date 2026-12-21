import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { verifyLedger } from '$lib/server/ledger/verify'
import { archiveAmend, archiveGet, archiveHistory, archiveHold, archiveList, archivePut, archiveReadBlob, archiveRelease, archiveVoid, verifyArchiveBlobs, type ArchiveDeps } from './service'
import { archiveBlobKey, diskArchiveStore } from './store'
import type { ActorSnapshot } from './types'

/**
 * The archive service on the test database (migration 0300): archiving numbers and appends,
 * the same bytes dedupe, shortening a retention period is refused, void/hold/release, and the
 * database itself refuses UPDATE on metadata versions and DELETE on documents. The tables are
 * append-only, so each case starts empty by truncating as superuser with the triggers off. Shares
 * the `archive` ledger with ledger.pg.spec.ts: must not run in parallel with it. Needs
 * DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()
const actor: ActorSnapshot = { id: 'u_archive_spec', kind: 'human', name: 'Ada' }
const TABLES = ['archive_links', 'archive_renditions', 'archive_metadata_versions', 'archive_holds', 'archive_documents', 'archive_blobs', 'archive_counters', 'archive_settings']

describe.skipIf(!url)('archive service (Postgres)', () => {
  let sql: postgres.Sql
  let deps: ArchiveDeps
  let dir: string

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 6, onnotice: () => {} })
    dir = await mkdtemp(join(tmpdir(), 'archive-pg-'))
    deps = { db: drizzle(sql, { schema }) as unknown as AppDatabase, store: diskArchiveStore(dir, archiveBlobKey({ TENANT_MASTER_KEY: 'spec' })) }
  })

  async function reset(): Promise<void> {
    await sql.begin(async (tx) => {
      for (const t of [...TABLES, 'ledger_events']) await tx.unsafe(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
      await tx.unsafe(`TRUNCATE ${TABLES.join(', ')}, ledger_events`)
      for (const t of [...TABLES, 'ledger_events']) await tx.unsafe(`ALTER TABLE ${t} ENABLE TRIGGER USER`)
      await tx.unsafe(`DELETE FROM ledger_heads`)
    })
  }

  afterAll(async () => {
    await reset()
    await sql.end()
    await rm(dir, { recursive: true, force: true })
  })

  beforeEach(reset)

  const put = (text: string, extra: Partial<Parameters<typeof archivePut>[2]> = {}) =>
    archivePut(deps, actor, {
      bytes: Buffer.from(text),
      filename: 'rechnung.pdf',
      mime: 'application/pdf',
      source: { kind: 'upload' },
      retentionClass: 'voucher',
      evidence: { by: 'person', userId: actor.id },
      metadata: { docType: 'invoice_in', documentDate: '2026-03-01', counterparty: { name: 'Acme GmbH' } },
      receivedAt: new Date('2026-03-02T09:00:00Z'),
      ...extra,
    })

  it('archives with a number, version 1 and an `archived` event that verifies', async () => {
    const a = await put('one')
    const year = new Date().getUTCFullYear()
    expect(a).toMatchObject({ number: `A-${year}-000001`, retainUntil: '2034-12-31', existing: false })
    const b = await put('two')
    expect(b.number).toBe(`A-${year}-000002`)
    const h = await archiveHistory(deps, a.documentId)
    expect(h.versions.map((v) => [v.version, v.reason])).toEqual([[1, 'archived']])
    expect(h.events.map((e) => e.kind)).toEqual(['archived'])
    expect(h.events[0]!.payload).toMatchObject({ number: a.number, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect((await archiveReadBlob(deps, a.documentId)).bytes.toString()).toBe('one')
    expect(await verifyLedger(deps.db, 'archive')).toMatchObject({ ok: true, count: 2 })
    expect(await verifyArchiveBlobs(deps)).toEqual({ ok: true, checked: 2, bad: [] })
    expect((await archiveList(deps, { limit: 10, q: 'acme' })).items).toHaveLength(2)
  })

  it('returns the existing document for the same bytes and appends nothing', async () => {
    const a = await put('same')
    const again = await put('same', { filename: 'copy.pdf' })
    expect(again).toEqual({ ...a, existing: true })
    expect(await verifyLedger(deps.db, 'archive')).toMatchObject({ count: 1 })
  })

  it('versions metadata, extends retention, refuses shortening it', async () => {
    const a = await put('amend')
    expect(await archiveAmend(deps, actor, a.documentId, { retentionClass: 'books', reason: 'is a ledger extract' })).toEqual({ version: 2, retainUntil: '2036-12-31' })
    await expect(archiveAmend(deps, actor, a.documentId, { retentionClass: 'business_letter', reason: 'oops' })).rejects.toThrow(/needs four eyes/)
    const h = await archiveHistory(deps, a.documentId)
    expect(h.versions.map((v) => v.version)).toEqual([1, 2])
    expect(h.events.map((e) => e.kind)).toEqual(['archived', 'metadata_versioned'])
  })

  it('voids without losing bytes and refuses amending a voided document', async () => {
    const a = await put('void')
    await archiveVoid(deps, actor, a.documentId, 'archived twice by mistake')
    const d = await archiveGet(deps, a.documentId)
    expect(d.document).toMatchObject({ status: 'voided', voidReason: 'archived twice by mistake' })
    expect((await archiveReadBlob(deps, a.documentId)).bytes.toString()).toBe('void')
    await expect(archiveAmend(deps, actor, a.documentId, { metadata: { docType: 'receipt' }, reason: 'x' })).rejects.toThrow(/voided/)
  })

  it('holds a fiscal year, shows it on the document, releases once', async () => {
    const a = await put('hold')
    const { holdId } = await archiveHold(deps, actor, { fiscalYear: 2026 }, 'audit', 'Betriebsprüfung 2026')
    expect((await archiveGet(deps, a.documentId)).holds.map((h) => h.id)).toEqual([holdId])
    await archiveRelease(deps, actor, holdId, 'audit closed')
    await expect(archiveRelease(deps, actor, holdId, 'again')).rejects.toThrow(/already released/)
  })

  it('the database refuses UPDATE on metadata versions and DELETE on documents', async () => {
    const a = await put('guard')
    await expect(sql.unsafe(`UPDATE archive_metadata_versions SET reason = 'x'`)).rejects.toThrow(/append-only/)
    await expect(sql.unsafe(`DELETE FROM archive_documents WHERE id = '${a.documentId}'`)).rejects.toThrow(/cannot be deleted/)
    await expect(sql.unsafe(`DELETE FROM archive_blobs`)).rejects.toThrow(/append-only/)
  })
})
