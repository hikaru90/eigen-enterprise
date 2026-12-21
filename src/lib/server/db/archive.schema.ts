import { sql } from 'drizzle-orm'
import { bigint, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * A1 · Archive core (migration 0300, plan/phase-business-ledger.md): the kernel's GoBD archive.
 * Triggers refuse UPDATE/DELETE/TRUNCATE on blobs, metadata versions, renditions and links, and
 * DELETE/TRUNCATE on documents, holds and counters; the app role has the same privileges revoked.
 * Actors are snapshots, no FK to user (C8). Only src/lib/server/archive writes here, and every
 * write there appends an `archive` ledger event in the same transaction.
 */

type Actor = { id: string; kind: string; name: string }

export const archiveBlobs = pgTable('archive_blobs', {
  sha256: text('sha256').primaryKey(),
  size: bigint('size', { mode: 'number' }).notNull(),
  mime: text('mime').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Gap-free document numbers per year of archiving (row locked FOR UPDATE by every archive). */
export const archiveCounters = pgTable('archive_counters', {
  year: integer('year').primaryKey(),
  last: integer('last').notNull(),
})

export const archiveDocuments = pgTable(
  'archive_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** A-<year>-<6 digits>. */
    number: text('number').notNull().unique('archive_documents_number_unique'),
    originalSha256: text('original_sha256')
      .notNull()
      .references(() => archiveBlobs.sha256),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    source: jsonb('source').$type<unknown>().notNull(),
    retentionClass: text('retention_class').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    documentDate: date('document_date'),
    retainUntil: date('retain_until').notNull(),
    status: text('status').notNull().default('active'),
    voidReason: text('void_reason'),
    currentVersion: integer('current_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: jsonb('created_by').$type<Actor>().notNull(),
  },
  (t) => [
    index('archive_documents_status_retain_idx').on(t.status, t.retainUntil),
    index('archive_documents_sha_idx').on(t.originalSha256),
    index('archive_documents_created_idx').on(t.createdAt),
    check('archive_documents_status_check', sql`${t.status} IN ('active', 'voided')`),
  ],
)

export const archiveMetadataVersions = pgTable(
  'archive_metadata_versions',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => archiveDocuments.id),
    version: integer('version').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actor: jsonb('actor').$type<Actor>().notNull(),
    reason: text('reason').notNull(),
    retentionClass: text('retention_class').notNull(),
    metadata: jsonb('metadata').$type<unknown>().notNull(),
    evidence: jsonb('evidence').$type<unknown>(),
  },
  (t) => [primaryKey({ name: 'archive_metadata_versions_pkey', columns: [t.documentId, t.version] })],
)

export const archiveRenditions = pgTable(
  'archive_renditions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => archiveDocuments.id),
    kind: text('kind').notNull(),
    sha256: text('sha256')
      .notNull()
      .references(() => archiveBlobs.sha256),
    mime: text('mime').notNull(),
    filename: text('filename').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    actor: jsonb('actor').$type<Actor>().notNull(),
  },
  (t) => [index('archive_renditions_document_idx').on(t.documentId)],
)

export const archiveLinks = pgTable(
  'archive_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => archiveDocuments.id),
    /** 'archive:<uuid>' | 'mail:<id>' | 'drive:<id>' | 'acc:booking:<id>' */
    toRef: text('to_ref').notNull(),
    relation: text('relation').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actor: jsonb('actor').$type<Actor>().notNull(),
  },
  (t) => [index('archive_links_document_idx').on(t.documentId)],
)

export const archiveHolds = pgTable(
  'archive_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fiscalYear: integer('fiscal_year'),
    documentIds: uuid('document_ids').array(),
    reason: text('reason').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: jsonb('created_by').$type<Actor>().notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: jsonb('released_by').$type<Actor>(),
    releaseReason: text('release_reason'),
  },
  (t) => [check('archive_holds_scope_check', sql`(${t.fiscalYear} IS NULL) <> (${t.documentIds} IS NULL)`)],
)

export const archiveSettings = pgTable(
  'archive_settings',
  {
    id: integer('id').primaryKey().default(1),
    financialInstitution: boolean('financial_institution').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('archive_settings_singleton', sql`${t.id} = 1`)],
)
