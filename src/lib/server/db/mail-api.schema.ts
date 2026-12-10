import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { userApiKey } from './brain.schema'

/**
 * One row per (key, idempotencyKey) sent through POST /api/mail/send (migration 0096). No longer read or
 * written since the Owlery port: /api/mail/send keeps its replays in mail_api_idempotency like every mail
 * API. Kept until a later `-- ee:contract` migration drops it (expand/contract).
 */
export const mailApiSend = pgTable(
  'mail_api_send',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    keyId: uuid('key_id')
      .notNull()
      .references(() => userApiKey.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    bodyHash: text('body_hash').notNull(),
    recipient: text('recipient').notNull(),
    status: text('status', { enum: ['pending', 'sent'] }).notNull(),
    messageId: text('message_id'),
    /** The sent-mail log row (mail_messages) and its send status, for replays (migration 0114). */
    logId: uuid('log_id'),
    sendStatus: text('send_status'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('mail_api_send_key_idem_idx').on(t.keyId, t.idempotencyKey)],
)

/**
 * Idempotency-Key of every mail API (Owlery's idempotency-service, migration 0278): API v1,
 * /api/mail/send and /api/mail/campaigns (src/lib/server/mail/api-v1/idempotency.ts). The first
 * answer per (key, Idempotency-Key) is replayed for 24 hours; the same key with another body is a
 * 409, one still running a 409 too.
 */
export const mailApiIdempotency = pgTable(
  'mail_api_idempotency',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    keyId: uuid('key_id')
      .notNull()
      .references(() => userApiKey.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    /** Method and path template, e.g. "POST /api/v1/emails". */
    route: text('route').notNull(),
    bodyHash: text('body_hash').notNull(),
    status: text('status', { enum: ['pending', 'done'] }).notNull(),
    responseStatus: integer('response_status'),
    response: jsonb('response').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('mail_api_idempotency_key_idx').on(t.keyId, t.idempotencyKey)],
)
