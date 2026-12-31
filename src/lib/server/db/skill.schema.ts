import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { SkillAudience, SkillFile, SkillWriter } from '$lib/skills/skill'
import { user } from './auth.schema'

/**
 * Skills (migration 0316, src/lib/server/skills/store.ts): how a kind of work is done, for the assistant and
 * the AI co-workers. Row security (enable_rls.sql) decides who reads and changes one by its audience.
 */
export const skill = pgTable(
  'skill',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Its author. A company skill moves to the owner when its author leaves (members/db-store.ts). */
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    whenToUse: text('when_to_use').notNull(),
    instructions: text('instructions').notNull(),
    files: jsonb('files').$type<SkillFile[]>().notNull().default([]),
    /** Where it was imported from; null for one written here. */
    sourceUrl: text('source_url'),
    license: text('license'),
    audience: text('audience').$type<SkillAudience>().notNull().default('private'),
    enabled: boolean('enabled').notNull().default(false),
    /** Written by the AI or from outside, and no person has read and switched it on yet (never with `enabled`). */
    review: boolean('review').notNull().default(false),
    /** Used for every request it fits, not only when the AI thinks of it. */
    alwaysUse: boolean('always_use').notNull().default(false),
    /** Written down by an AI co-worker after a finished job (learned.ts). */
    learned: boolean('learned').notNull().default(false),
    /** A learned one no person has read yet: the co-workers work by it, nobody's assistant does. */
    coworkersOnly: boolean('coworkers_only').notNull().default(false),
    version: integer('version').notNull().default(1),
    /** Whose words the current text is. */
    writtenBy: text('written_by').$type<SkillWriter>().notNull().default('person'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('skill_user_idx').on(t.userId), index('skill_audience_idx').on(t.audience)],
)

/** A skill's earlier texts (migration 0317); the current one is in `skill`. */
export const skillVersion = pgTable(
  'skill_version',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skill.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    name: text('name').notNull(),
    whenToUse: text('when_to_use').notNull(),
    instructions: text('instructions').notNull(),
    files: jsonb('files').$type<SkillFile[]>().notNull().default([]),
    writtenBy: text('written_by').$type<SkillWriter>().notNull(),
    /** Who the skill was for while this text was in it: words written for oneself stay one's own. */
    audience: text('audience').$type<SkillAudience>().notNull(),
    replacedAt: timestamp('replaced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.number] })],
)
