import { sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { appendLedgerEvent } from '$lib/server/ledger/append'
import { periodStartYear, retainUntil as computeRetainUntil } from './retention'
import type { ArchiveStore } from './store'
import {
  ArchiveError,
  ARCHIVED_CLASSES,
  archiveMetadataSchema,
  archiveSourceSchema,
  classEvidenceSchema,
  DOCUMENT_STATUSES,
  HOLD_REASONS,
  RENDITION_KINDS,
  type ActorSnapshot,
  type ArchivedClass,
  type ArchiveMetadata,
  type ArchiveSource,
  type ClassEvidence,
  type DocType,
  type DocumentStatus,
  type HoldReason,
  type RenditionKind,
} from './types'

/**
 * The archive service (GoBD, plan/phase-business-ledger.md A1). Kernel-only: nothing in the
 * module SDK reaches it. Every mutation runs in one transaction that writes its rows AND appends
 * an `archive` ledger event (subjectId = document id, payload with the sha256s, so a verify can
 * check the bytes against the chain). Bytes go to the store before the transaction: the store
 * cannot roll back, and an unreferenced sealed blob is harmless (nothing can remove it anyway).
 */

export type ArchiveDeps = { db: AppDatabase; store: ArchiveStore }

type Tx = AppDatabase

const ARCHIVE = 'archive' as const

function rows<T>(r: unknown): T[] {
  return rowsFromDbExecute<T>(r)
}

/** JSON-only copy (drops undefined keys) so jsonb and the ledger's canonical form agree. */
function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function inTx<T>(db: AppDatabase, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction((tx) => fn(tx as unknown as Tx))
}

function event(tx: Tx, actor: ActorSnapshot, kind: string, subjectId: string | null, payload: unknown) {
  return appendLedgerEvent(tx, { ledger: ARCHIVE, actor, kind, subjectId, payload: plain(payload) })
}

function assertClass(cls: string): asserts cls is ArchivedClass {
  if (!(ARCHIVED_CLASSES as readonly string[]).includes(cls))
    throw new ArchiveError('invalid', `"${cls}" is not an archived retention class (one of ${ARCHIVED_CLASSES.join(', ')}); carriers and not-required documents are never archived`)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Postgres uuid[] literal (drizzle would expand a JS array into a tuple). */
function uuidArray(ids: string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new ArchiveError('invalid', `"${id}" is not a document id`)
  return `{${ids.join(',')}}`
}

function nonEmpty(s: string, what: string): string {
  if (!s.trim()) throw new ArchiveError('invalid', `${what} is required`)
  return s.trim()
}

async function financialInstitution(tx: Tx): Promise<boolean> {
  await tx.execute(sql`INSERT INTO archive_settings (id) VALUES (1) ON CONFLICT DO NOTHING`)
  const [s] = rows<{ financial_institution: boolean }>(await tx.execute(sql`SELECT financial_institution FROM archive_settings WHERE id = 1`))
  if (!s) throw new Error('archive_settings row missing after insert')
  return s.financial_institution
}

/** Next gap-free number for `year`; the counter row is locked until the caller's transaction ends. */
async function nextNumber(tx: Tx, year: number): Promise<string> {
  await tx.execute(sql`INSERT INTO archive_counters (year, last) VALUES (${year}, 0) ON CONFLICT DO NOTHING`)
  const [c] = rows<{ last: number }>(await tx.execute(sql`SELECT last FROM archive_counters WHERE year = ${year} FOR UPDATE`))
  if (!c) throw new Error(`archive counter for ${year} missing after insert`)
  const next = Number(c.last) + 1
  await tx.execute(sql`UPDATE archive_counters SET last = ${next} WHERE year = ${year}`)
  return `A-${year}-${String(next).padStart(6, '0')}`
}

async function recordBlob(tx: Tx, sha256: string, size: number, mime: string): Promise<void> {
  await tx.execute(sql`INSERT INTO archive_blobs (sha256, size, mime) VALUES (${sha256}, ${size}, ${mime}) ON CONFLICT DO NOTHING`)
}

type DocRow = {
  id: string
  number: string
  original_sha256: string
  filename: string
  mime: string
  size: string | number
  source: ArchiveSource
  retention_class: ArchivedClass
  received_at: Date | string
  document_date: string | null
  retain_until: string
  status: DocumentStatus
  void_reason: string | null
  current_version: number
  created_at: Date | string
  created_by: ActorSnapshot
}

// Dates as text: the driver would otherwise turn a `date` into a local-midnight Date.
const DOC_COLUMNS = sql`d.id, d.number, d.original_sha256, d.filename, d.mime, d.size, d.source, d.retention_class, d.received_at,
  d.document_date::text AS document_date, d.retain_until::text AS retain_until, d.status, d.void_reason, d.current_version,
  d.created_at, d.created_by`

export type ArchiveDocument = {
  id: string
  number: string
  originalSha256: string
  filename: string
  mime: string
  size: number
  source: ArchiveSource
  retentionClass: ArchivedClass
  receivedAt: string
  documentDate: string | null
  retainUntil: string
  status: DocumentStatus
  voidReason: string | null
  currentVersion: number
  createdAt: string
  createdBy: ActorSnapshot
}

const iso = (d: Date | string) => new Date(d).toISOString()

function toDoc(r: DocRow): ArchiveDocument {
  return {
    id: r.id,
    number: r.number,
    originalSha256: r.original_sha256,
    filename: r.filename,
    mime: r.mime,
    size: Number(r.size),
    source: r.source,
    retentionClass: r.retention_class,
    receivedAt: iso(r.received_at),
    documentDate: r.document_date,
    retainUntil: r.retain_until,
    status: r.status,
    voidReason: r.void_reason,
    currentVersion: Number(r.current_version),
    createdAt: iso(r.created_at),
    createdBy: r.created_by,
  }
}

async function lockDoc(tx: Tx, id: string): Promise<ArchiveDocument> {
  const [r] = rows<DocRow>(await tx.execute(sql`SELECT ${DOC_COLUMNS} FROM archive_documents d WHERE d.id = ${id} FOR UPDATE`))
  if (!r) throw new ArchiveError('not_found', `archived document ${id} not found`)
  return toDoc(r)
}

async function currentMetadata(tx: Tx, doc: ArchiveDocument): Promise<ArchiveMetadata> {
  const [v] = rows<{ metadata: ArchiveMetadata }>(
    await tx.execute(sql`SELECT metadata FROM archive_metadata_versions WHERE document_id = ${doc.id} AND version = ${doc.currentVersion}`),
  )
  if (!v) throw new Error(`archived document ${doc.number}: metadata version ${doc.currentVersion} missing`)
  return v.metadata
}

// ── Mutations ────────────────────────────────────────────────────────────────

export type ArchivePutInput = {
  bytes: Uint8Array
  filename: string
  mime: string
  source: ArchiveSource
  retentionClass: ArchivedClass
  evidence: ClassEvidence
  metadata: ArchiveMetadata
  receivedAt?: Date
}

export async function archivePut(
  deps: ArchiveDeps,
  actor: ActorSnapshot,
  input: ArchivePutInput,
): Promise<{ documentId: string; number: string; retainUntil: string; existing: boolean }> {
  assertClass(input.retentionClass)
  const filename = nonEmpty(input.filename, 'filename')
  const mime = nonEmpty(input.mime, 'mime')
  const source = plain(archiveSourceSchema.parse(input.source))
  const evidence = plain(classEvidenceSchema.parse(input.evidence))
  const metadata = plain(archiveMetadataSchema.parse(input.metadata))
  if (input.bytes.byteLength === 0) throw new ArchiveError('invalid', 'refusing to archive an empty document')
  const receivedAt = input.receivedAt ?? new Date()
  if (Number.isNaN(receivedAt.getTime())) throw new ArchiveError('invalid', 'receivedAt is not a valid date')

  const blob = await deps.store.put(input.bytes)
  return inTx(deps.db, async (tx) => {
    // Lock the counter first so two archivers of the same bytes serialise before the dedupe check.
    const year = new Date().getUTCFullYear()
    await tx.execute(sql`INSERT INTO archive_counters (year, last) VALUES (${year}, 0) ON CONFLICT DO NOTHING`)
    await tx.execute(sql`SELECT last FROM archive_counters WHERE year = ${year} FOR UPDATE`)
    const [same] = rows<{ id: string; number: string; retain_until: string }>(
      await tx.execute(
        sql`SELECT id, number, retain_until::text AS retain_until FROM archive_documents
            WHERE original_sha256 = ${blob.sha256} AND status = 'active' ORDER BY created_at LIMIT 1`,
      ),
    )
    if (same) return { documentId: same.id, number: same.number, retainUntil: same.retain_until, existing: true }

    const documentDate = metadata.documentDate ?? null
    const until = computeRetainUntil(input.retentionClass, documentDate, receivedAt, { financialInstitution: await financialInstitution(tx) })
    const number = await nextNumber(tx, year)
    await recordBlob(tx, blob.sha256, blob.size, mime)
    const [doc] = rows<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO archive_documents (number, original_sha256, filename, mime, size, source, retention_class, received_at,
                                       document_date, retain_until, created_by)
        VALUES (${number}, ${blob.sha256}, ${filename}, ${mime}, ${blob.size}, ${JSON.stringify(source)}::jsonb, ${input.retentionClass},
                ${receivedAt.toISOString()}::timestamptz, ${documentDate}::date, ${until}::date, ${JSON.stringify(actor)}::jsonb)
        RETURNING id`),
    )
    if (!doc) throw new Error('archive_documents insert returned no row')
    await tx.execute(sql`
      INSERT INTO archive_metadata_versions (document_id, version, actor, reason, retention_class, metadata, evidence)
      VALUES (${doc.id}, 1, ${JSON.stringify(actor)}::jsonb, 'archived', ${input.retentionClass}, ${JSON.stringify(metadata)}::jsonb,
              ${JSON.stringify(evidence)}::jsonb)`)
    await event(tx, actor, 'archived', doc.id, {
      number,
      sha256: blob.sha256,
      size: blob.size,
      mime,
      filename,
      source,
      retentionClass: input.retentionClass,
      receivedAt: receivedAt.toISOString(),
      documentDate,
      retainUntil: until,
      version: 1,
      metadata,
      evidence,
    })
    return { documentId: doc.id, number, retainUntil: until, existing: false }
  })
}

export async function archiveAmend(
  deps: ArchiveDeps,
  actor: ActorSnapshot,
  id: string,
  input: { metadata?: ArchiveMetadata; retentionClass?: ArchivedClass; reason: string },
): Promise<{ version: number; retainUntil: string }> {
  const reason = nonEmpty(input.reason, 'a reason for the change')
  if (input.metadata === undefined && input.retentionClass === undefined) throw new ArchiveError('invalid', 'nothing to amend: give metadata or a retention class')
  if (input.retentionClass !== undefined) assertClass(input.retentionClass)
  const nextMeta = input.metadata === undefined ? undefined : plain(archiveMetadataSchema.parse(input.metadata))
  return inTx(deps.db, async (tx) => {
    const doc = await lockDoc(tx, id)
    if (doc.status === 'voided') throw new ArchiveError('voided', `archived document ${doc.number} is voided; its metadata can no longer change`)
    const metadata = nextMeta ?? (await currentMetadata(tx, doc))
    const cls = input.retentionClass ?? doc.retentionClass
    const documentDate = metadata.documentDate ?? null
    const until = computeRetainUntil(cls, documentDate, new Date(doc.receivedAt), { financialInstitution: await financialInstitution(tx) })
    // 'YYYY-MM-DD' strings compare in date order.
    if (until < doc.retainUntil)
      throw new ArchiveError(
        'shortening',
        `this change would end the retention of ${doc.number} on ${until} instead of ${doc.retainUntil}: shortening a retention period needs four eyes`,
      )
    const version = doc.currentVersion + 1
    await tx.execute(sql`
      INSERT INTO archive_metadata_versions (document_id, version, actor, reason, retention_class, metadata, evidence)
      VALUES (${doc.id}, ${version}, ${JSON.stringify(actor)}::jsonb, ${reason}, ${cls}, ${JSON.stringify(metadata)}::jsonb, NULL)`)
    await tx.execute(sql`
      UPDATE archive_documents SET current_version = ${version}, retention_class = ${cls}, document_date = ${documentDate}::date,
             retain_until = ${until}::date
      WHERE id = ${doc.id}`)
    await event(tx, actor, 'metadata_versioned', doc.id, {
      number: doc.number,
      sha256: doc.originalSha256,
      version,
      reason,
      retentionClass: cls,
      previousRetentionClass: doc.retentionClass,
      documentDate,
      retainUntil: until,
      previousRetainUntil: doc.retainUntil,
      metadata,
    })
    return { version, retainUntil: until }
  })
}

export async function archiveVoid(deps: ArchiveDeps, actor: ActorSnapshot, id: string, reason: string): Promise<void> {
  const why = nonEmpty(reason, 'a reason for voiding')
  await inTx(deps.db, async (tx) => {
    const doc = await lockDoc(tx, id)
    if (doc.status === 'voided') throw new ArchiveError('already', `archived document ${doc.number} is already voided`)
    // Bytes, versions and the retention date stay: voiding marks, it never erases.
    await tx.execute(sql`UPDATE archive_documents SET status = 'voided', void_reason = ${why} WHERE id = ${doc.id}`)
    await event(tx, actor, 'voided', doc.id, { number: doc.number, sha256: doc.originalSha256, reason: why })
  })
}

export async function archiveLink(deps: ArchiveDeps, actor: ActorSnapshot, id: string, toRef: string, relation: string): Promise<{ linkId: string }> {
  const ref = nonEmpty(toRef, 'a link target')
  const rel = nonEmpty(relation, 'a link relation')
  // Structural check of the reference format only (which store it points into), not its meaning.
  if (!/^(archive:[0-9a-f-]{36}|mail:.+|drive:.+|acc:booking:.+)$/.test(ref))
    throw new ArchiveError('invalid', `"${ref}" is not a link target (archive:<uuid>, mail:<id>, drive:<id> or acc:booking:<id>)`)
  return inTx(deps.db, async (tx) => {
    const doc = await lockDoc(tx, id)
    if (ref.startsWith('archive:')) {
      const [target] = rows<{ id: string }>(await tx.execute(sql`SELECT id FROM archive_documents WHERE id = ${ref.slice('archive:'.length)}`))
      if (!target) throw new ArchiveError('invalid', `link target ${ref} is not an archived document`)
    }
    const [l] = rows<{ id: string }>(
      await tx.execute(sql`INSERT INTO archive_links (document_id, to_ref, relation, actor) VALUES (${doc.id}, ${ref}, ${rel}, ${JSON.stringify(actor)}::jsonb) RETURNING id`),
    )
    if (!l) throw new Error('archive_links insert returned no row')
    await event(tx, actor, 'linked', doc.id, { number: doc.number, linkId: l.id, toRef: ref, relation: rel })
    return { linkId: l.id }
  })
}

export async function archiveAddRendition(
  deps: ArchiveDeps,
  actor: ActorSnapshot,
  id: string,
  input: { bytes: Uint8Array; kind: RenditionKind; mime: string; filename: string },
): Promise<{ renditionId: string; sha256: string }> {
  if (!(RENDITION_KINDS as readonly string[]).includes(input.kind)) throw new ArchiveError('invalid', `"${input.kind}" is not a rendition kind (${RENDITION_KINDS.join(', ')})`)
  const mime = nonEmpty(input.mime, 'mime')
  const filename = nonEmpty(input.filename, 'filename')
  if (input.bytes.byteLength === 0) throw new ArchiveError('invalid', 'refusing to add an empty rendition')
  const blob = await deps.store.put(input.bytes)
  return inTx(deps.db, async (tx) => {
    const doc = await lockDoc(tx, id)
    await recordBlob(tx, blob.sha256, blob.size, mime)
    const [r] = rows<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO archive_renditions (document_id, kind, sha256, mime, filename, actor)
        VALUES (${doc.id}, ${input.kind}, ${blob.sha256}, ${mime}, ${filename}, ${JSON.stringify(actor)}::jsonb) RETURNING id`),
    )
    if (!r) throw new Error('archive_renditions insert returned no row')
    await event(tx, actor, 'rendition_added', doc.id, {
      number: doc.number,
      renditionId: r.id,
      kind: input.kind,
      sha256: blob.sha256,
      size: blob.size,
      mime,
      filename,
    })
    return { renditionId: r.id, sha256: blob.sha256 }
  })
}

export type HoldScope = { fiscalYear: number } | { documentIds: string[] }

export async function archiveHold(deps: ArchiveDeps, actor: ActorSnapshot, scope: HoldScope, reason: HoldReason, note: string | null): Promise<{ holdId: string }> {
  if (!(HOLD_REASONS as readonly string[]).includes(reason)) throw new ArchiveError('invalid', `"${reason}" is not a hold reason (${HOLD_REASONS.join(', ')})`)
  const fiscalYear = 'fiscalYear' in scope ? scope.fiscalYear : null
  const documentIds = 'documentIds' in scope ? [...new Set(scope.documentIds)] : null
  if (fiscalYear !== null && (!Number.isInteger(fiscalYear) || fiscalYear < 1900 || fiscalYear > 9999)) throw new ArchiveError('invalid', `${fiscalYear} is not a fiscal year`)
  if (documentIds !== null && documentIds.length === 0) throw new ArchiveError('invalid', 'a hold on documents needs at least one document')
  return inTx(deps.db, async (tx) => {
    if (documentIds) {
      const found = rows<{ id: string }>(await tx.execute(sql`SELECT id FROM archive_documents WHERE id = ANY(${uuidArray(documentIds)}::uuid[])`))
      const missing = documentIds.filter((d) => !found.some((f) => f.id === d))
      if (missing.length) throw new ArchiveError('not_found', `not archived documents: ${missing.join(', ')}`)
    }
    const [h] = rows<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO archive_holds (fiscal_year, document_ids, reason, note, created_by)
        VALUES (${fiscalYear}, ${documentIds ? uuidArray(documentIds) : null}::uuid[], ${reason}, ${note}, ${JSON.stringify(actor)}::jsonb) RETURNING id`),
    )
    if (!h) throw new Error('archive_holds insert returned no row')
    await event(tx, actor, 'held', null, { holdId: h.id, fiscalYear, documentIds, reason, note })
    return { holdId: h.id }
  })
}

export async function archiveRelease(deps: ArchiveDeps, actor: ActorSnapshot, holdId: string, reason: string): Promise<void> {
  const why = nonEmpty(reason, 'a reason for releasing the hold')
  await inTx(deps.db, async (tx) => {
    const [h] = rows<{ id: string; released_at: Date | null }>(await tx.execute(sql`SELECT id, released_at FROM archive_holds WHERE id = ${holdId} FOR UPDATE`))
    if (!h) throw new ArchiveError('not_found', `hold ${holdId} not found`)
    if (h.released_at) throw new ArchiveError('already', `hold ${holdId} was already released on ${iso(h.released_at)}`)
    await tx.execute(sql`UPDATE archive_holds SET released_at = now(), released_by = ${JSON.stringify(actor)}::jsonb, release_reason = ${why} WHERE id = ${holdId}`)
    await event(tx, actor, 'released', null, { holdId, reason: why })
  })
}

export type ArchiveSettings = { financialInstitution: boolean; updatedAt: string }

export async function archiveSettings(deps: Pick<ArchiveDeps, 'db'>): Promise<ArchiveSettings> {
  const [s] = rows<{ financial_institution: boolean; updated_at: Date | string }>(
    await deps.db.execute(sql`SELECT financial_institution, updated_at FROM archive_settings WHERE id = 1`),
  )
  // No row yet = never changed: the column default (not a financial institution) is the setting.
  return s ? { financialInstitution: s.financial_institution, updatedAt: iso(s.updated_at) } : { financialInstitution: false, updatedAt: new Date(0).toISOString() }
}

export async function setArchiveSettings(
  deps: ArchiveDeps,
  actor: ActorSnapshot,
  input: { financialInstitution: boolean },
): Promise<{ financialInstitution: boolean; extended: number }> {
  return inTx(deps.db, async (tx) => {
    const before = await financialInstitution(tx)
    await tx.execute(sql`SELECT id FROM archive_settings WHERE id = 1 FOR UPDATE`)
    await tx.execute(sql`UPDATE archive_settings SET financial_institution = ${input.financialInstitution}, updated_at = now() WHERE id = 1`)
    let extended = 0
    if (input.financialInstitution && !before) {
      // Vouchers now run 10 years from the same start year (periodStartYear); only ever later.
      const updated = rows<{ id: string }>(
        await tx.execute(sql`
          UPDATE archive_documents
          SET retain_until = GREATEST(retain_until, make_date(GREATEST(COALESCE(EXTRACT(YEAR FROM document_date)::int, 0),
                                                                        EXTRACT(YEAR FROM received_at AT TIME ZONE 'UTC')::int) + 10, 12, 31))
          WHERE status = 'active' AND retention_class = 'voucher'
            AND retain_until < make_date(GREATEST(COALESCE(EXTRACT(YEAR FROM document_date)::int, 0),
                                                  EXTRACT(YEAR FROM received_at AT TIME ZONE 'UTC')::int) + 10, 12, 31)
          RETURNING id`),
      )
      extended = updated.length
    }
    // Switching off never shortens what was already set.
    await event(tx, actor, 'settings_changed', null, { financialInstitution: input.financialInstitution, previous: before, extendedVouchers: extended })
    return { financialInstitution: input.financialInstitution, extended }
  })
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** The fiscal year a document belongs to: the start year of its retention period. */
const PERIOD_YEAR = sql`GREATEST(COALESCE(EXTRACT(YEAR FROM d.document_date)::int, 0), EXTRACT(YEAR FROM d.received_at AT TIME ZONE 'UTC')::int)`

export type ArchiveListInput = {
  year?: number
  docType?: DocType
  retentionClass?: ArchivedClass
  status?: DocumentStatus
  q?: string
  createdBy?: string
  limit: number
  cursor?: string | null
}

export type ArchiveListItem = ArchiveDocument & { docType: DocType; counterpartyName: string | null }

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify([createdAt, id]), 'utf8').toString('base64url')
}

function decodeCursor(c: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string') return [v[0], v[1]]
  } catch {
    // fall through to the error below
  }
  throw new ArchiveError('invalid', 'invalid archive list cursor')
}

export async function archiveList(deps: Pick<ArchiveDeps, 'db'>, input: ArchiveListInput): Promise<{ items: ArchiveListItem[]; nextCursor: string | null }> {
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 500) throw new ArchiveError('invalid', 'limit must be an integer from 1 to 500')
  if (input.status !== undefined && !(DOCUMENT_STATUSES as readonly string[]).includes(input.status)) throw new ArchiveError('invalid', `"${input.status}" is not a document status`)
  const where: SQL[] = [sql`TRUE`]
  if (input.year !== undefined) where.push(sql`${PERIOD_YEAR} = ${input.year}`)
  if (input.docType !== undefined) where.push(sql`v.metadata->>'docType' = ${input.docType}`)
  if (input.retentionClass !== undefined) where.push(sql`d.retention_class = ${input.retentionClass}`)
  if (input.status !== undefined) where.push(sql`d.status = ${input.status}`)
  if (input.createdBy !== undefined) where.push(sql`d.created_by->>'id' = ${input.createdBy}`)
  if (input.q?.trim()) {
    // A plain text filter the person typed, not a meaning decision.
    const like = `%${input.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    where.push(sql`(d.filename ILIKE ${like} OR d.number ILIKE ${like} OR v.metadata->'counterparty'->>'name' ILIKE ${like})`)
  }
  if (input.cursor) {
    const [at, id] = decodeCursor(input.cursor)
    where.push(sql`(d.created_at, d.id) < (${at}::timestamptz, ${id}::uuid)`)
  }
  const found = rows<DocRow & { doc_type: DocType; counterparty_name: string | null }>(
    await deps.db.execute(sql`
      SELECT ${DOC_COLUMNS}, v.metadata->>'docType' AS doc_type, v.metadata->'counterparty'->>'name' AS counterparty_name
      FROM archive_documents d
      JOIN archive_metadata_versions v ON v.document_id = d.id AND v.version = d.current_version
      WHERE ${sql.join(where, sql` AND `)}
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT ${input.limit + 1}`),
  )
  const page = found.slice(0, input.limit)
  const items = page.map((r) => ({ ...toDoc(r), docType: r.doc_type, counterpartyName: r.counterparty_name }))
  const last = items.at(-1)
  return { items, nextCursor: found.length > input.limit && last ? encodeCursor(last.createdAt, last.id) : null }
}

export type ArchiveRendition = { id: string; kind: RenditionKind; sha256: string; mime: string; filename: string; createdAt: string; actor: ActorSnapshot }
export type ArchiveLinkRow = { id: string; toRef: string; relation: string; at: string; actor: ActorSnapshot }
export type ArchiveHold = {
  id: string
  fiscalYear: number | null
  documentIds: string[] | null
  reason: HoldReason
  note: string | null
  createdAt: string
  createdBy: ActorSnapshot
  releasedAt: string | null
  releasedBy: ActorSnapshot | null
  releaseReason: string | null
}

type HoldRow = {
  id: string
  fiscal_year: number | null
  document_ids: string[] | null
  reason: HoldReason
  note: string | null
  created_at: Date | string
  created_by: ActorSnapshot
  released_at: Date | string | null
  released_by: ActorSnapshot | null
  release_reason: string | null
}

function toHold(r: HoldRow): ArchiveHold {
  return {
    id: r.id,
    fiscalYear: r.fiscal_year,
    documentIds: r.document_ids,
    reason: r.reason,
    note: r.note,
    createdAt: iso(r.created_at),
    createdBy: r.created_by,
    releasedAt: r.released_at ? iso(r.released_at) : null,
    releasedBy: r.released_by,
    releaseReason: r.release_reason,
  }
}

export type ArchiveDocumentDetail = {
  document: ArchiveDocument
  metadata: ArchiveMetadata
  renditions: ArchiveRendition[]
  links: ArchiveLinkRow[]
  holds: ArchiveHold[]
}

export async function archiveGet(deps: Pick<ArchiveDeps, 'db'>, id: string): Promise<ArchiveDocumentDetail> {
  const db = deps.db
  const [r] = rows<DocRow>(await db.execute(sql`SELECT ${DOC_COLUMNS} FROM archive_documents d WHERE d.id = ${id}`))
  if (!r) throw new ArchiveError('not_found', `archived document ${id} not found`)
  const document = toDoc(r)
  const metadata = await currentMetadata(db, document)
  const renditions = rows<{ id: string; kind: RenditionKind; sha256: string; mime: string; filename: string; created_at: Date | string; actor: ActorSnapshot }>(
    await db.execute(sql`SELECT id, kind, sha256, mime, filename, created_at, actor FROM archive_renditions WHERE document_id = ${id} ORDER BY created_at, id`),
  ).map((x) => ({ id: x.id, kind: x.kind, sha256: x.sha256, mime: x.mime, filename: x.filename, createdAt: iso(x.created_at), actor: x.actor }))
  const links = rows<{ id: string; to_ref: string; relation: string; at: Date | string; actor: ActorSnapshot }>(
    await db.execute(sql`SELECT id, to_ref, relation, at, actor FROM archive_links WHERE document_id = ${id} ORDER BY at, id`),
  ).map((x) => ({ id: x.id, toRef: x.to_ref, relation: x.relation, at: iso(x.at), actor: x.actor }))
  const year = periodStartYear(document.documentDate, new Date(document.receivedAt))
  const holds = rows<HoldRow>(
    await db.execute(sql`SELECT * FROM archive_holds WHERE fiscal_year = ${year} OR ${id}::uuid = ANY(document_ids) ORDER BY created_at`),
  ).map(toHold)
  return { document, metadata, renditions, links, holds }
}

export type ArchiveHistory = {
  versions: { version: number; at: string; actor: ActorSnapshot; reason: string; retentionClass: ArchivedClass; metadata: ArchiveMetadata; evidence: ClassEvidence | null }[]
  events: { seq: number; at: string; actor: ActorSnapshot; kind: string; payload: unknown; hash: string }[]
}

export async function archiveHistory(deps: Pick<ArchiveDeps, 'db'>, id: string): Promise<ArchiveHistory> {
  const db = deps.db
  const versions = rows<{
    version: number
    at: Date | string
    actor: ActorSnapshot
    reason: string
    retention_class: ArchivedClass
    metadata: ArchiveMetadata
    evidence: ClassEvidence | null
  }>(await db.execute(sql`SELECT version, at, actor, reason, retention_class, metadata, evidence FROM archive_metadata_versions WHERE document_id = ${id} ORDER BY version`))
  if (versions.length === 0) throw new ArchiveError('not_found', `archived document ${id} not found`)
  const events = rows<{ seq: string | number; at: Date | string; actor: ActorSnapshot; kind: string; payload: unknown; hash: string }>(
    await db.execute(sql`SELECT seq, at, actor, kind, payload, hash FROM ledger_events WHERE ledger = ${ARCHIVE} AND subject_id = ${id} ORDER BY seq`),
  )
  return {
    versions: versions.map((v) => ({
      version: Number(v.version),
      at: iso(v.at),
      actor: v.actor,
      reason: v.reason,
      retentionClass: v.retention_class,
      metadata: v.metadata,
      evidence: v.evidence,
    })),
    events: events.map((e) => ({ seq: Number(e.seq), at: iso(e.at), actor: e.actor, kind: e.kind, payload: e.payload, hash: e.hash })),
  }
}

export async function archiveReadBlob(deps: ArchiveDeps, id: string, renditionId?: string): Promise<{ bytes: Buffer; mime: string; filename: string }> {
  const [ref] = renditionId
    ? rows<{ sha256: string; mime: string; filename: string }>(
        await deps.db.execute(sql`SELECT sha256, mime, filename FROM archive_renditions WHERE id = ${renditionId} AND document_id = ${id}`),
      )
    : rows<{ sha256: string; mime: string; filename: string }>(
        await deps.db.execute(sql`SELECT original_sha256 AS sha256, mime, filename FROM archive_documents WHERE id = ${id}`),
      )
  if (!ref) throw new ArchiveError('not_found', renditionId ? `rendition ${renditionId} of archived document ${id} not found` : `archived document ${id} not found`)
  return { bytes: await deps.store.get(ref.sha256), mime: ref.mime, filename: ref.filename }
}

export async function archiveHolds(deps: Pick<ArchiveDeps, 'db'>, input: { active?: boolean } = {}): Promise<ArchiveHold[]> {
  const filter = input.active === undefined ? sql`TRUE` : input.active ? sql`released_at IS NULL` : sql`released_at IS NOT NULL`
  return rows<HoldRow>(await deps.db.execute(sql`SELECT * FROM archive_holds WHERE ${filter} ORDER BY created_at DESC`)).map(toHold)
}

export async function archiveCounts(
  deps: Pick<ArchiveDeps, 'db'>,
): Promise<{ year: number; retentionClass: ArchivedClass; status: DocumentStatus; count: number }[]> {
  return rows<{ year: number; retention_class: ArchivedClass; status: DocumentStatus; count: string | number }>(
    await deps.db.execute(sql`
      SELECT ${PERIOD_YEAR} AS year, d.retention_class, d.status, count(*) AS count
      FROM archive_documents d GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3`),
  ).map((r) => ({ year: Number(r.year), retentionClass: r.retention_class, status: r.status, count: Number(r.count) }))
}

/** Re-reads every blob documents and renditions reference and checks it still hashes to its name. */
export async function verifyArchiveBlobs(deps: ArchiveDeps): Promise<{ ok: boolean; checked: number; bad: { sha256: string; reason: string }[] }> {
  const shas = rows<{ sha256: string }>(
    await deps.db.execute(sql`SELECT original_sha256 AS sha256 FROM archive_documents UNION SELECT sha256 FROM archive_renditions ORDER BY 1`),
  )
  const bad: { sha256: string; reason: string }[] = []
  for (const { sha256 } of shas) {
    try {
      // get() opens the seal and re-hashes; any mismatch or missing file throws.
      await deps.store.get(sha256)
    } catch (err) {
      bad.push({ sha256, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { ok: bad.length === 0, checked: shas.length, bad }
}
