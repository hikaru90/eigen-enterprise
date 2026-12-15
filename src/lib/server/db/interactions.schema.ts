import { sql } from 'drizzle-orm'
import { index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * The interaction ledger (migration 0283, plan/phase-crm.md §3.1): who talked to whom and when,
 * reported by Email, Calendar and Calls through ctx.interactions. Metadata only — never a subject,
 * body or snippet. Company-level tables (no RLS): every member may read them. Written only by
 * src/lib/server/interactions/store.ts.
 */

export const INTERACTION_SOURCE_KINDS = ['mail', 'meeting', 'call', 'message'] as const
export const INTERACTION_DIRECTION_VALUES = ['inbound', 'outbound', 'internal', 'meeting'] as const
export const INTERACTION_PARTICIPANT_ROLES = ['from', 'to', 'cc', 'guest'] as const
export const INTERACTION_BACKFILL_STATUSES = ['pending', 'running', 'done', 'failed'] as const

export const interaction = pgTable(
  'interaction',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceModule: text('source_module').notNull(),
    sourceKind: text('source_kind', { enum: INTERACTION_SOURCE_KINDS }).notNull(),
    sourceId: text('source_id').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    direction: text('direction', { enum: INTERACTION_DIRECTION_VALUES }).notNull(),
    /** The member on our side; null for a shared mailbox. */
    memberUserId: text('member_user_id').references(() => user.id, { onDelete: 'set null' }),
    /** Our side's channel, lower case: the mailbox's address, a calendar's address. */
    via: text('via'),
    /** The same exchange seen from several sides; totals count it once. */
    exchangeId: text('exchange_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('interaction_source_idx').on(t.sourceModule, t.sourceId),
    index('interaction_member_idx').on(t.memberUserId, t.occurredAt.desc()).where(sql`${t.memberUserId} IS NOT NULL`),
  ],
)

export const interactionParticipant = pgTable(
  'interaction_participant',
  {
    interactionId: uuid('interaction_id')
      .notNull()
      .references(() => interaction.id, { onDelete: 'cascade' }),
    /** Trimmed, lower case. */
    address: text('address').notNull(),
    role: text('role', { enum: INTERACTION_PARTICIPANT_ROLES }).notNull(),
    /** The interaction's time, copied so a lookup by address reads one index in time order. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'interaction_participant_pk', columns: [t.interactionId, t.address, t.role] }),
    index('interaction_participant_address_idx').on(t.address, t.occurredAt.desc()),
    // Migration 0286: the host reversed, so a domain and its subdomains are one range (summarizeKeys).
    index('interaction_participant_rhost_idx').using('btree', sql`reverse(split_part(${t.address}, '@', 2)) text_pattern_ops`),
  ],
)

/** A member who keeps their own mailbox, calendar and calls out of the ledger. */
export const interactionOptOut = pgTable('interaction_opt_out', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** One run of interactions.backfill (job interactions_backfill). */
export const interactionBackfillRun = pgTable(
  'interaction_backfill_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestedBy: text('requested_by').notNull(),
    /** Set: only this member's own sources; null: the whole company. */
    memberUserId: text('member_user_id'),
    status: text('status', { enum: INTERACTION_BACKFILL_STATUSES }).notNull().default('pending'),
    /** Reports sent per module and kind. */
    counts: jsonb('counts').$type<Record<string, Record<string, number>>>().notNull().default({}),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('interaction_backfill_run_created_idx').on(t.createdAt.desc())],
)
