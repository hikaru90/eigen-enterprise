import { sql } from 'drizzle-orm'
import { bigint, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { BrainAudience, BrainConsumer, BrainEntityHints, BrainMetaLevel, BrainPassStop } from '$lib/server/brain/intake/types'

/**
 * The brain's intake (migration 0227, plan/phase-brain-wiki.md W1): the newest version of every
 * item a module reported (src/lib/server/brain/intake/types.ts), company scope. RLS (enable_rls.sql):
 * a member reads only the items whose audience admits them; only the kernel's intake (the admin
 * pool) writes. `brain_item_consumer_state` is each compiler's queue over it.
 */

export const brainItem = pgTable(
  'brain_item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceModule: text('source_module').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    /** Null = owned by the company itself (a website page). Not a foreign key: the item outlives nobody's account silently. */
    ownerUserId: text('owner_user_id'),
    /** The trace (a chat reply's) whose change last reported this item: its graph/wiki passes run under it. */
    causeTraceId: uuid('cause_trace_id'),
    audience: jsonb('audience').$type<BrainAudience>().notNull(),
    title: text('title').notNull(),
    text: text('text').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    ref: text('ref').notNull(),
    entityHints: jsonb('entity_hints').$type<BrainEntityHints>(),
    /** Set by a delete report; the row stays so every compiler learns of it. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** `brain.meta_level` in shadow: the logged choice and the version it was decided for. */
    metaLevel: text('meta_level').$type<BrainMetaLevel>(),
    metaLevelVersion: bigint('meta_level_version', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_item_source_uidx').on(t.sourceModule, t.sourceKind, t.sourceId),
    index('brain_item_owner_idx').on(t.ownerUserId),
    index('brain_item_cause_trace_idx').on(t.causeTraceId).where(sql`${t.causeTraceId} IS NOT NULL`),
  ],
)

export const BRAIN_CONSUMER_STATUSES = ['pending', 'processed', 'failed'] as const
export type BrainConsumerStatus = (typeof BRAIN_CONSUMER_STATUSES)[number]

export const brainItemConsumerState = pgTable(
  'brain_item_consumer_state',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => brainItem.id, { onDelete: 'cascade' }),
    consumer: text('consumer').$type<BrainConsumer>().notNull(),
    /** The item version this consumer finished (null = never). */
    processedVersion: bigint('processed_version', { mode: 'number' }),
    status: text('status').$type<BrainConsumerStatus>().notNull().default('pending'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** A worker holds the item until then (migration 0238): no other worker claims it meanwhile; an expired lease (a crashed pass) frees it. */
    claimedUntil: timestamp('claimed_until', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'brain_item_consumer_state_pk', columns: [t.itemId, t.consumer] }),
    index('brain_item_consumer_state_queue_idx').on(t.consumer, t.status, t.updatedAt),
  ],
)

/** One compiler pass over the intake (migration 0238): what it claimed and did, and why it stopped early (null = it ran out of items). */
export const brainIntakePass = pgTable(
  'brain_intake_pass',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    consumer: text('consumer').$type<BrainConsumer>().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    claimed: integer('claimed').notNull(),
    processed: integer('processed').notNull(),
    failed: integer('failed').notNull(),
    /** Claimed but handed back unprocessed (the pass stopped early); they wait for the next pass. */
    released: integer('released').notNull(),
    concurrency: integer('concurrency').notNull(),
    stoppedBy: text('stopped_by').$type<BrainPassStop>(),
  },
  (t) => [index('brain_intake_pass_consumer_idx').on(t.consumer, t.finishedAt)],
)
