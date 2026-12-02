import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * Brain patterns (migration 0222, wishes 2026-12-03 stream M, ported from eigenMesh Patterns):
 * what the brain noticed across one person's recent thoughts, written once per person per UTC
 * day by one judge call and read by memory.patterns. The payload carries the person's own
 * thought summaries, so it is sealed with their key (payload_encrypted). Private (RLS on user_id).
 */
export const brainPatternDigest = pgTable(
  'brain_pattern_digest',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** UTC calendar day (YYYY-MM-DD) the digest was written for. */
    day: text('day').notNull(),
    payloadEncrypted: text('payload_encrypted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('brain_pattern_digest_user_day_uq').on(t.userId, t.day)],
)

export const lightningCardKinds = ['do', 'sort', 'unblock'] as const
export const lightningCardStatuses = ['pending', 'answered', 'superseded', 'expired'] as const

/**
 * Lightning questions (migration 0223, ported from eigenMesh "Now"): one quick question at a
 * time about the person's own pile. A deck (up to 12 cards) is written by one model call; the
 * card's kind and target are chosen structurally, the model only writes text/why/suggestion
 * (payload_encrypted, the person's key). hidden_until keeps a target off later decks.
 * Private (RLS on user_id).
 */
export const lightningCard = pgTable(
  'lightning_card',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    deckNumber: integer('deck_number').notNull(),
    position: integer('position').notNull(),
    kind: text('kind', { enum: lightningCardKinds }).notNull(),
    targetThoughtId: uuid('target_thought_id'),
    targetProjectEntityId: uuid('target_project_entity_id'),
    payloadEncrypted: text('payload_encrypted').notNull(),
    status: text('status', { enum: lightningCardStatuses }).default('pending').notNull(),
    answer: text('answer'),
    hiddenUntil: timestamp('hidden_until', { withTimezone: true }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('lightning_card_deck_position_uq').on(t.userId, t.day, t.deckNumber, t.position),
    index('lightning_card_user_status_idx').on(t.userId, t.status),
  ],
)
