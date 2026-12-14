import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import type {
  BrainActivityVerb,
  BrainEntityKind,
  BrainIdentifierKind,
  BrainResolutionMethod,
} from '$lib/server/brain/graph/kinds'
import type { BrainAudience } from '$lib/server/brain/intake/types'
import { brainItem } from './brain-intake.schema'

/**
 * The company graph (migration 0228, plan/phase-brain-wiki.md W2 + Appendix A), compiled from the
 * brain's intake by src/lib/server/brain/graph/. Company scope, apart from the per-person brain.
 * RLS (enable_rls.sql): entities and aliases are readable by every member; content, mentions and
 * activity only through `access_keys` (`u:<user id>`, `*`); only the compiler (admin pool) writes.
 */

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector'
  },
})

export const brainEntity = pgTable(
  'brain_entity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').$type<BrainEntityKind>().notNull(),
    canonicalKey: text('canonical_key').notNull(),
    label: text('label').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }),
    /** A member of the company (resolved by user id, never by a model). */
    memberUserId: text('member_user_id'),
    /** Set by brain.entity_merge: this entity lives on as that one. */
    mergedInto: uuid('merged_into').references((): AnyPgColumn => brainEntity.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_entity_kind_key_uidx').on(t.kind, t.canonicalKey),
    uniqueIndex('brain_entity_member_uidx')
      .on(t.memberUserId)
      .where(sql`${t.memberUserId} IS NOT NULL`),
    index('brain_entity_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
)

export const brainEntityAlias = pgTable(
  'brain_entity_alias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityId: uuid('entity_id')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<BrainEntityKind>().notNull(),
    aliasKey: text('alias_key').notNull(),
    label: text('label').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_entity_alias_kind_key_uidx').on(t.kind, t.aliasKey),
    index('brain_entity_alias_entity_idx').on(t.entityId),
  ],
)

/**
 * What keys an entity by structure (migration 0283, plan/phase-crm.md C0): an `organisation` by its
 * registrable web domain, a `person` by an email address (normalised: identifiers.ts). One identifier
 * belongs to one entity (unique on kind + value); a merge moves it to the survivor, so it always sits
 * on a live entity. `source`: `member` (a member's own address), `intake` (a module's structured
 * address hint), `person` (added by `added_by`), `module:<id>`. Readable by every member, like aliases.
 */
export const brainEntityIdentifier = pgTable(
  'brain_entity_identifier',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityId: uuid('entity_id')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<BrainIdentifierKind>().notNull(),
    value: text('value').notNull(),
    source: text('source').notNull(),
    addedBy: text('added_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_entity_identifier_kind_value_uidx').on(t.kind, t.value),
    index('brain_entity_identifier_entity_idx').on(t.entityId),
    check('brain_entity_identifier_kind', sql`${t.kind} IN ('domain', 'email')`),
  ],
)

export const brainResolutionLog = pgTable(
  'brain_resolution_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id').references(() => brainItem.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<BrainEntityKind>().notNull(),
    mentionKey: text('mention_key').notNull(),
    entityId: uuid('entity_id').references(() => brainEntity.id, { onDelete: 'set null' }),
    method: text('method').$type<BrainResolutionMethod>().notNull(),
    candidateIds: uuid('candidate_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    decisionIds: text('decision_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('brain_resolution_log_entity_idx').on(t.entityId)],
)

export const brainContent = pgTable(
  'brain_content',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => brainItem.id, { onDelete: 'cascade' }),
    itemVersion: bigint('item_version', { mode: 'number' }).notNull(),
    sourceModule: text('source_module').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id').notNull(),
    ref: text('ref').notNull(),
    ownerUserId: text('owner_user_id'),
    audience: jsonb('audience').$type<BrainAudience>().notNull(),
    /** Title + text, sealed with the company key (crypto/tenant-encryption.ts, scope 'company'). */
    sealedText: text('sealed_text').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }).notNull(),
    tsv: tsvector('tsv').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    accessKeys: text('access_keys').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_content_item_uidx').on(t.itemId),
    index('brain_content_access_gin_idx').using('gin', t.accessKeys),
    index('brain_content_tsv_gin_idx').using('gin', t.tsv),
    index('brain_content_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
)

export const brainContentEntity = pgTable(
  'brain_content_entity',
  {
    contentId: uuid('content_id')
      .notNull()
      .references(() => brainContent.id, { onDelete: 'cascade' }),
    entityId: uuid('entity_id')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    accessKeys: text('access_keys').array().notNull(),
  },
  (t) => [
    primaryKey({ name: 'brain_content_entity_pk', columns: [t.contentId, t.entityId] }),
    index('brain_content_entity_entity_idx').on(t.entityId),
    index('brain_content_entity_access_gin_idx').using('gin', t.accessKeys),
  ],
)

export const brainActivity = pgTable(
  'brain_activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorEntityId: uuid('actor_entity_id')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    verb: text('verb').$type<BrainActivityVerb>().notNull(),
    objectEntityId: uuid('object_entity_id')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    contentId: uuid('content_id')
      .notNull()
      .references(() => brainContent.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull(),
    accessKeys: text('access_keys').array().notNull(),
  },
  (t) => [
    index('brain_activity_content_idx').on(t.contentId),
    index('brain_activity_actor_idx').on(t.actorEntityId),
    index('brain_activity_object_idx').on(t.objectEntityId),
    index('brain_activity_access_gin_idx').using('gin', t.accessKeys),
  ],
)

/**
 * The background dedupe's pair memory (migration 0238, round 6 X8; src/lib/server/brain/graph/dedupe.ts).
 * One row per pair of entities the job looked at (entity_a < entity_b): `merged`, `different`
 * (never looked at again) or `waiting`: not sure, so left apart — no one is asked; an admin may
 * decide it (brain.dedupe_decide), the job looks again only on new evidence (`names_seen`,
 * `mentions_seen`, migration 0249).
 */
export const BRAIN_DEDUPE_STATUSES = ['merged', 'different', 'waiting'] as const
export type BrainDedupeStatus = (typeof BRAIN_DEDUPE_STATUSES)[number]

export const brainDedupePair = pgTable(
  'brain_dedupe_pair',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityA: uuid('entity_a')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    entityB: uuid('entity_b')
      .notNull()
      .references(() => brainEntity.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<BrainEntityKind>().notNull(),
    distance: real('distance').notNull(),
    status: text('status').$type<BrainDedupeStatus>().notNull(),
    decisionId: text('decision_id'),
    /** `name` (identical names), `jev` (sure), or the user id of the person who answered. */
    decidedBy: text('decided_by'),
    mergedInto: uuid('merged_into').references(() => brainEntity.id, { onDelete: 'set null' }),
    /** The known names of both entries at the last look; null: looked at before 0249, without evidence. */
    namesSeen: integer('names_seen'),
    /** The mentions of the less mentioned entry at the last look. */
    mentionsSeen: integer('mentions_seen'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('brain_dedupe_pair_uidx').on(t.entityA, t.entityB),
    index('brain_dedupe_pair_status_idx').on(t.status),
    check('brain_dedupe_pair_order', sql`${t.entityA} < ${t.entityB}`),
  ],
)
