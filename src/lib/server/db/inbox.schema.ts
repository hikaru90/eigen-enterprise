import { sql } from 'drizzle-orm'
import { boolean, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'
import { mailDomains } from './email.schema'

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
})

/**
 * Mailboxes (migrations 0129 + 0131, plan/email-inbox.md S1/S3): receiving addresses and
 * the mail they hold. Company-level tables (no RLS); who reads what is decided
 * in modules/email/inbox/service.ts. Consumed only by modules/email/inbox/db-store.ts.
 */

export const mailboxes = pgTable(
  'mailboxes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind', { enum: ['personal', 'shared'] }).notNull(),
    ownerUserId: text('owner_user_id').references(() => user.id, { onDelete: 'set null' }),
    /** A members group id (shared mailboxes). Groups are files-first, so no FK. */
    groupId: text('group_id'),
    displayName: text('display_name'),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /** Arrived mail is read ahead: to-dos or a summary above it (0251). */
    aiTriage: boolean('ai_triage').notNull().default(true),
    /** A reply is prepared as a draft when a mail needs one (0251). */
    aiReplies: boolean('ai_replies').notNull().default(true),
    /** Arrived mail is sorted into Spam by the decision model when it is spam (0287). */
    aiSpam: boolean('ai_spam').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('mailboxes_personal_owner_idx').on(t.ownerUserId).where(sql`${t.kind} = 'personal'`),
    index('mailboxes_group_idx').on(t.groupId).where(sql`${t.groupId} IS NOT NULL`),
  ],
)

export const mailboxAddresses = pgTable(
  'mailbox_addresses',
  {
    address: text('address').primaryKey(),
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => mailDomains.id, { onDelete: 'restrict' }),
    isPrimary: boolean('is_primary').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('mailbox_addresses_primary_idx').on(t.mailboxId).where(sql`${t.isPrimary}`),
    index('mailbox_addresses_mailbox_idx').on(t.mailboxId),
  ],
)

export const inboxMessages = pgTable(
  'inbox_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    folder: text('folder', { enum: ['inbox', 'sent', 'spam', 'trash', 'archive'] }).notNull(),
    threadId: uuid('thread_id').notNull(),
    messageId: text('message_id'),
    sesMessageId: text('ses_message_id'),
    inReplyTo: text('in_reply_to'),
    references: text('references').array().notNull().default(sql`'{}'::text[]`),
    from: jsonb('from').notNull(),
    to: jsonb('to').notNull().default(sql`'[]'::jsonb`),
    cc: jsonb('cc').notNull().default(sql`'[]'::jsonb`),
    /** Only the sender's own copy in Sent has any (migration 0132). */
    bcc: jsonb('bcc').notNull().default(sql`'[]'::jsonb`),
    subject: text('subject').notNull(),
    snippet: text('snippet').notNull(),
    textBody: text('text_body'),
    htmlBody: text('html_body'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    starred: boolean('starred').notNull().default(false),
    verdicts: jsonb('verdicts'),
    rawS3Key: text('raw_s3_key'),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('inbox_messages_ses_idx').on(t.mailboxId, t.sesMessageId).where(sql`${t.sesMessageId} IS NOT NULL`),
    index('inbox_messages_folder_idx').on(t.mailboxId, t.folder, t.receivedAt.desc()),
    index('inbox_messages_thread_idx').on(t.mailboxId, t.threadId),
    index('inbox_messages_message_id_idx').on(t.mailboxId, t.messageId).where(sql`${t.messageId} IS NOT NULL`),
  ],
)

/**
 * Attachment metadata of received mail (migration 0131, S3). Bytes are re-read
 * from the raw MIME object on download: `partIndex` is the position in
 * mailparser's attachment list, `checksum` its md5. `blocked` = virus FAIL.
 */
export const inboxAttachments = pgTable(
  'inbox_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => inboxMessages.id, { onDelete: 'cascade' }),
    partIndex: integer('part_index').notNull(),
    filename: text('filename'),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    contentId: text('content_id'),
    checksum: text('checksum').notNull(),
    blocked: boolean('blocked').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('inbox_attachments_part_idx').on(t.messageId, t.partIndex)],
)

/** A mailbox's labels (migration 0142): named, one colour from INBOX_LABEL_COLORS, any number per mail. */
export const inboxLabels = pgTable(
  'inbox_labels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('inbox_labels_name_idx').on(t.mailboxId, sql`lower(${t.name})`)],
)

export const inboxMessageLabels = pgTable(
  'inbox_message_labels',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => inboxMessages.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .notNull()
      .references(() => inboxLabels.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.labelId] }), index('inbox_message_labels_label_idx').on(t.labelId)],
)

/**
 * A domain's catch-all (migration 0243): mail to an address on the domain that no
 * mailbox holds goes to this mailbox. One per domain; no row = off.
 */
export const mailboxCatchAlls = pgTable(
  'mailbox_catch_alls',
  {
    domainId: uuid('domain_id')
      .primaryKey()
      .references(() => mailDomains.id, { onDelete: 'cascade' }),
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('mailbox_catch_alls_mailbox_idx').on(t.mailboxId)],
)

/** A person's saved signature for one mailbox (migration 0309): plain text, without the "-- " line. */
export const mailboxSignatures = pgTable(
  'mailbox_signatures',
  {
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.mailboxId, t.userId] })],
)

/**
 * Senders whose mail a mailbox's reader took out of Spam (migration 0308): later mail from the address
 * goes to the Inbox when the receiving checks prove it is theirs. Moving their mail to Spam removes the row.
 */
export const mailboxTrustedSenders = pgTable(
  'mailbox_trusted_senders',
  {
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    /** The From address, lower case. */
    address: text('address').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.mailboxId, t.address] })],
)

/**
 * A mail being written, kept in its mailbox (migration 0250): whoever reads the mailbox reads its
 * drafts. Recipient fields as typed. `version` counts the saves (a save from an older copy is
 * refused); `sendingAt` is set while a person's send runs, so two tabs never send it twice.
 * Consumed only by modules/email/inbox/draft-store.ts.
 */
export const inboxDrafts = pgTable(
  'inbox_drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mailboxId: uuid('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    mode: text('mode', { enum: ['new', 'reply', 'replyAll', 'forward'] }).notNull(),
    parentId: uuid('parent_id').references(() => inboxMessages.id, { onDelete: 'cascade' }),
    to: text('to').notNull().default(''),
    cc: text('cc').notNull().default(''),
    bcc: text('bcc').notNull().default(''),
    subject: text('subject').notNull().default(''),
    body: text('body').notNull().default(''),
    /** 'ai' = a reply the AI prepared (nobody has sent or asked for it). */
    origin: text('origin', { enum: ['person', 'ai'] }).notNull().default('person'),
    /**
     * An AI reply nobody has taken up yet (0294): shown on its mail, not in Drafts; it goes when the
     * mail is archived, trashed or marked spam. A person's save or "Use" makes it a normal draft.
     */
    suggested: boolean('suggested').notNull().default(false),
    version: integer('version').notNull().default(1),
    sendingAt: timestamp('sending_at', { withTimezone: true }),
    /** Null = the AI. */
    createdBy: text('created_by'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('inbox_drafts_mailbox_idx').on(t.mailboxId, t.updatedAt.desc()),
    index('inbox_drafts_parent_idx').on(t.parentId).where(sql`${t.parentId} IS NOT NULL`),
  ],
)

/** A draft's own files. Their bytes live here until the draft is sent or deleted. */
export const inboxDraftAttachments = pgTable(
  'inbox_draft_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => inboxDrafts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('inbox_draft_attachments_position_idx').on(t.draftId, t.position)],
)

/**
 * An arrived mail, read ahead (migration 0251): Clef's answers (null = the mailbox's switch was off),
 * the summary when there is nothing to do, and whether a reply is still to be prepared.
 * Consumed only by modules/email/inbox/triage-store.ts.
 */
export const inboxTriage = pgTable('inbox_triage', {
  messageId: uuid('message_id')
    .primaryKey()
    .references(() => inboxMessages.id, { onDelete: 'cascade' }),
  needsAction: boolean('needs_action'),
  needsReply: boolean('needs_reply'),
  summary: text('summary'),
  replyState: text('reply_state', { enum: ['none', 'wanted', 'done'] }).notNull().default('none'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** A mail's to-dos. `takenBy` turned it into their own task (`taskId`); nothing does that by itself. */
export const inboxTodos = pgTable(
  'inbox_todos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => inboxTriage.messageId, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    takenBy: text('taken_by'),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    taskId: text('task_id'),
  },
  (t) => [uniqueIndex('inbox_todos_position_idx').on(t.messageId, t.position)],
)
