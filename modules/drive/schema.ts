import { sql } from 'drizzle-orm'
import { bigint, boolean, check,doublePrecision, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * Drive's tables, owned by the module (plan/phase-module-repos.md R4; moved here from the core's
 * src/lib/server/db/drive.schema.ts, drive on the SDK). They still live in the company schema:
 * the core reads drive_folder / drive_file / drive_revision for the company export's file bytes,
 * drive_blob_ref (kept by triggers on drive_file and drive_revision) for the plan's storage count,
 * and drive_storage for its blob store, so they are not adopted into mod_drive yet
 * (plan/progress.md, drive step 4). The module reaches them through ctx.data (db.ts).
 */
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

/**
 * "Sort loose files into folders" (migration 0207, wish b6549cf1): a suggestion to move one of a
 * person's loose files (at their My drive's top level) into one of their folders. Jev picked the
 * folder (decision kind drive.folder_fit, `decision_id`); nothing moves until the person accepts.
 * `pending` until accepted or dismissed; a dismissed pair is not suggested again.
 */
export const driveFolderSuggestion = pgTable(
  'drive_folder_suggestion',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    fileId: text('file_id')
      .notNull()
      .references(() => driveFile.id, { onDelete: 'cascade' }),
    folderId: text('folder_id')
      .notNull()
      .references(() => driveFolder.id, { onDelete: 'cascade' }),
    decisionId: text('decision_id').notNull(),
    confidence: doublePrecision('confidence').notNull(),
    status: text('status', { enum: ['pending', 'accepted', 'dismissed'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    index('drive_folder_suggestion_owner_idx').on(t.ownerId, t.status),
    uniqueIndex('drive_folder_suggestion_pending_uq').on(t.ownerId, t.fileId).where(sql`${t.status} = 'pending'`),
    check('drive_folder_suggestion_status_check', sql`${t.status} in ('pending', 'accepted', 'dismissed')`),
  ],
)

/**
 * New-folder suggestions (migration 0243): loose files of a person no existing folder fits,
 * grouped by their embeddings; `name` is the folder name the LLM wrote. Accepting makes the
 * folder at the top of My drive (or reuses a top-level one of exactly that name) and moves
 * `file_ids` in; `folder_id` is that folder. A dismissed group is not suggested again.
 */
export const driveNewFolderSuggestion = pgTable(
  'drive_new_folder_suggestion',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    fileIds: text('file_ids').array().notNull(),
    status: text('status', { enum: ['pending', 'accepted', 'dismissed'] }).notNull(),
    folderId: text('folder_id').references(() => driveFolder.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    index('drive_new_folder_suggestion_owner_idx').on(t.ownerId, t.status),
    check('drive_new_folder_suggestion_status_check', sql`${t.status} in ('pending', 'accepted', 'dismissed')`),
  ],
)

/**
 * One row per blob a Drive file or revision points at (migration 0227): its
 * size and how many rows point at it. Kept exact by triggers on drive_file and
 * drive_revision (same transaction, cascades included); storageBytes() sums it.
 */
export const driveBlobRef = pgTable(
  'drive_blob_ref',
  {
    sha256: text('sha256').primaryKey(),
    size: bigint('size', { mode: 'number' }).notNull(),
    refs: integer('refs').notNull(),
  },
  (t) => [check('drive_blob_ref_refs_check', sql`${t.refs} >= 0`)],
)

/**
 * Where Drive keeps its bytes (migration 0235, plan/phase-drive-storage.md): one row 'drive'; no
 * row or backend 'local' = the server's disk. 's3' = an S3-compatible bucket; secret_sealed is the
 * secret access key sealed under a TENANT_MASTER_KEY-derived key. copy_* is the disk-to-bucket copy job.
 */
export const driveStorage = pgTable(
  'drive_storage',
  {
    id: text('id').primaryKey().default('drive'),
    backend: text('backend').notNull().default('local'),
    bucket: text('bucket'),
    region: text('region'),
    endpoint: text('endpoint'),
    prefix: text('prefix').notNull().default(''),
    pathStyle: boolean('path_style').notNull().default(false),
    accessKeyId: text('access_key_id'),
    secretSealed: text('secret_sealed'),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    copyState: text('copy_state').notNull().default('idle'),
    copyTotal: integer('copy_total').notNull().default(0),
    copyCopied: integer('copy_copied').notNull().default(0),
    copySkipped: integer('copy_skipped').notNull().default(0),
    copyFailed: integer('copy_failed').notNull().default(0),
    copyError: text('copy_error'),
    copyStartedAt: timestamp('copy_started_at', { withTimezone: true }),
    copyFinishedAt: timestamp('copy_finished_at', { withTimezone: true }),
  },
  (t) => [
    check('drive_storage_one_row', sql`${t.id} = 'drive'`),
    check('drive_storage_backend_check', sql`${t.backend} IN ('local', 's3')`),
    check('drive_storage_copy_state_check', sql`${t.copyState} IN ('idle', 'running', 'done', 'failed')`),
    check(
      'drive_storage_s3_complete',
      sql`${t.backend} <> 's3' OR (${t.bucket} IS NOT NULL AND ${t.region} IS NOT NULL AND ${t.accessKeyId} IS NOT NULL AND ${t.secretSealed} IS NOT NULL)`,
    ),
  ],
)
