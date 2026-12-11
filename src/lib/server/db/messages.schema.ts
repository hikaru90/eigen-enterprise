import { sql } from 'drizzle-orm'
import { bigint, bigserial, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid, vector, type AnyPgColumn } from 'drizzle-orm/pg-core'

/**
 * Messages core (plan/phase-workspace.md C1, migration 0109). Company-level
 * tables (no RLS): access is decided in the messages service through the
 * access contract (channels) and membership rows (DMs).
 *
 * The messages module owns these tables (modules/messages/schema.ts, the same definitions): the host
 * adopts them into mod_messages and leaves compatibility views under these names. This copy stays for
 * the core's remaining readers (the co-workers' foreign keys, the access store's existence checks,
 * the activity patterns, the speech writing samples, the export rules) until they read through
 * Messages' ports; the contract step (drizzle/next-release/messages_adoption_contract.sql) waits for
 * that. Change both files together.
 */

export const messageConversations = pgTable('message_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind', { enum: ['channel', 'dm'] }).notNull(),
  name: text('name'),
  topic: text('topic').default('').notNull(),
  private: boolean('private').default(false).notNull(),
  archived: boolean('archived').default(false).notNull(),
  /** Sorted member ids joined by ","; DMs only — dedupes a member set. */
  dmKey: text('dm_key').unique(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const messageConversationMembers = pgTable(
  'message_conversation_members',
  {
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => messageConversations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    /** Last heartbeat while the person had this conversation open (push suppression). */
    viewingAt: timestamp('viewing_at', { withTimezone: true }),
    /** Last new-message push to the person's devices (migration 0233): a later read clears them all (wish 0c009f9c). */
    pushedAt: timestamp('pushed_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId], name: 'message_conversation_members_pk' })],
)

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => messageConversations.id, { onDelete: 'cascade' }),
  authorId: text('author_id').notNull(),
  /** Markdown source; rendered + sanitized at display time. */
  body: text('body').notNull(),
  /** The thread's parent (C2); null = a top-level message. */
  parentId: uuid('parent_id').references((): AnyPgColumn => messages.id, { onDelete: 'set null' }),
  /** The message this one quotes (0151, WhatsApp-style "Reply"); same conversation, enforced by the service. */
  replyToId: uuid('reply_to_id').references((): AnyPgColumn => messages.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  editedAt: timestamp('edited_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  /** A call line (0123): how a DM/channel call ended; null for ordinary messages. One per call. */
  call: jsonb('call').$type<{ callId: string; outcome: 'ended' | 'missed' | 'declined'; durationSeconds: number | null }>(),
  /** Written by AI (0225, wish 49a4c24a): the principal at post time; null = the author typed it. */
  sentBy: jsonb('sent_by').$type<{ kind: 'assistant' | 'coworker'; agentId: string | null }>(),
  /** The summary of a voice message's transcript, the body (0247); null = none. Dropped when the body is edited. */
  voiceSummary: text('voice_summary'),
}, (t) => [
  /** Keyword search inside a conversation (0207). */
  index('messages_body_fts_idx').using('gin', sql`to_tsvector('simple', ${t.body})`),
])

/**
 * A message's embedding for semantic search (0207): filled lazily when someone searches the
 * conversation; an edit drops the row so the new text is embedded again.
 */
export const messageEmbeddings = pgTable('message_embeddings', {
  messageId: uuid('message_id')
    .primaryKey()
    .references(() => messages.id, { onDelete: 'cascade' }),
  embedding: vector('embedding', { dimensions: 1536 }).notNull(),
  embeddedAt: timestamp('embedded_at', { withTimezone: true }).defaultNow().notNull(),
})

export const messageEvents = pgTable('message_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  kind: text('kind', {
    enum: ['message.created', 'message.edited', 'message.deleted', 'message.reacted', 'conversation.created', 'conversation.read', 'conversation.renamed'],
  }).notNull(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => messageConversations.id, { onDelete: 'cascade' }),
  messageId: uuid('message_id'),
  /** conversation.read only: whose read state changed (delivered to that person alone). */
  userId: text('user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Emoji reactions (C2, 0111): one row per (message, person, emoji). */
export const messageReactions = pgTable(
  'message_reactions',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji], name: 'message_reactions_pk' })],
)

/** Drive files a message carries (C2, 0111; voice recordings 0156): a display snapshot; bytes + access live in the Drive. */
export const messageAttachments = pgTable(
  'message_attachments',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    fileId: text('file_id').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    /** Set: this file is the message's dictated voice recording, this long (0156). Null for ordinary files. */
    voiceDurationMs: integer('voice_duration_ms'),
    /** A Drive file shared as a link (0220, Contribute 80e2808a), not uploaded into the conversation's folder. */
    link: boolean('link').default(false).notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.fileId], name: 'message_attachments_pk' })],
)

/** The Drive folder a conversation's attachments land in ('root' = the shared "Messages" folder). */
export const messageDriveFolders = pgTable('message_drive_folders', {
  scope: text('scope').primaryKey(),
  folderId: text('folder_id').notNull(),
})

/**
 * Who a message mentions (0205): the composer's @handles resolved against the
 * member list when it is posted or edited (modules/messages/mentions.ts). The
 * notification bell lists a person's mentions from here.
 */
export const messageMentions = pgTable(
  'message_mentions',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId], name: 'message_mentions_pk' }), index('message_mentions_user_idx').on(t.userId)],
)
