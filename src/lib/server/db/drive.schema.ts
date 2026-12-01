import { sql } from 'drizzle-orm'
import { bigint, check, index, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * Drive metadata (migration 0109, plan/phase-workspace.md D1 + W-5). Bytes
 * live on disk as content-addressed blobs (sha256); these rows say what is
 * where, who made it, and every revision of a Markdown/CSV file. Archiving
 * (migration 0126) is a state on a folder or file: when and by whom, both
 * set or both null. `source` (migration 0133) marks a read-only copy a
 * source plugin wrote through Drive's system writer (null: made by people).
 */

export const driveFolder = pgTable(
  'drive_folder',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    ownerId: text('owner_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    archivedBy: text('archived_by'),
    source: text('source'),
  },
  (t) => [
    index('drive_folder_parent_idx').on(t.parentId),
    uniqueIndex('drive_folder_source_root_uq').on(t.source).where(sql`${t.source} is not null and ${t.parentId} is null`),
    index('drive_folder_archived_idx').on(t.archivedAt).where(sql`${t.archivedAt} is not null`),
    check('drive_folder_archived_pair_check', sql`(${t.archivedAt} is null) = (${t.archivedBy} is null)`),
  ],
)

export const driveFile = pgTable(
  'drive_file',
  {
    id: text('id').primaryKey(),
    folderId: text('folder_id'),
    name: text('name').notNull(),
    ownerId: text('owner_id').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    archivedBy: text('archived_by'),
    source: text('source'),
    /** When the file says it is from (migration 0143): EXIF capture or PDF creation; both null when it records none. */
    contentDate: timestamp('content_date', { withTimezone: true }),
    contentDateKind: text('content_date_kind', { enum: ['taken', 'created'] }),
  },
  (t) => [
    index('drive_file_folder_idx').on(t.folderId),
    index('drive_file_sha_idx').on(t.sha256),
    index('drive_file_archived_idx').on(t.archivedAt).where(sql`${t.archivedAt} is not null`),
    index('drive_file_live_updated_idx').on(t.updatedAt).where(sql`${t.trashedAt} is null and ${t.archivedAt} is null`),
    check('drive_file_archived_pair_check', sql`(${t.archivedAt} is null) = (${t.archivedBy} is null)`),
    check('drive_file_content_date_pair_check', sql`(${t.contentDate} is null) = (${t.contentDateKind} is null)`),
    check('drive_file_content_date_kind_check', sql`${t.contentDateKind} is null or ${t.contentDateKind} in ('taken', 'created')`),
  ],
)

export const driveRevision = pgTable(
  'drive_revision',
  {
    id: text('id').primaryKey(),
    fileId: text('file_id').notNull(),
    sha256: text('sha256').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    authorId: text('author_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('drive_revision_file_idx').on(t.fileId, t.createdAt), index('drive_revision_sha_idx').on(t.sha256)],
)

/**
 * Files whose revisions are switched off (migration 0208, Contribute d046cd3f): a row = off,
 * saves then fold into the newest revision instead of adding one. No row = on (the default).
 */
export const driveRevisionOff = pgTable('drive_revision_off', {
  fileId: text('file_id').primaryKey(),
  setBy: text('set_by').notNull(),
  setAt: timestamp('set_at', { withTimezone: true }).notNull(),
})

/**
 * A source's stable key → its Drive item (migration 0133): the system writer
 * upserts by key. content_sha is the sha256 of a file's bytes (null for folders).
 */
export const driveSourceItems = pgTable(
  'drive_source_items',
  {
    source: text('source').notNull(),
    externalKey: text('external_key').notNull(),
    itemId: text('item_id').notNull(),
    kind: text('kind', { enum: ['folder', 'file'] }).notNull(),
    parentKey: text('parent_key'),
    contentSha: text('content_sha'),
  },
  (t) => [
    primaryKey({ name: 'drive_source_items_pk', columns: [t.source, t.externalKey] }),
    uniqueIndex('drive_source_items_item_uq').on(t.kind, t.itemId),
    // Prefix lookups (LIKE 'repo:1/%', migration 0162).
    index('drive_source_items_key_prefix_idx').on(t.source, t.externalKey.op('text_pattern_ops')),
    check('drive_source_items_kind_check', sql`${t.kind} in ('folder', 'file')`),
  ],
)

/** One editor at a time per Markdown/CSV file (migration 0110, W-6): the holding session and its heartbeat. */
export const driveEditLock = pgTable('drive_edit_lock', {
  fileId: text('file_id').primaryKey(),
  userId: text('user_id').notNull(),
  sessionId: text('session_id').notNull(),
  acquiredAt: timestamp('acquired_at', { withTimezone: true }).notNull(),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull(),
})
