import { bigserial, check, date, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { user } from './auth.schema'

/**
 * Usage signals (migration 0306; fleet feature `activity`, src/lib/server/fleet/activity.ts): whether the company
 * uses its server, counted here. The rows never leave the server: the fleet report carries day counts and totals
 * only. Company-level (no RLS).
 */

/** One row per session created for a human production member (auth.ts databaseHooks.session.create.after). */
export const memberSignIns = pgTable(
  'member_sign_ins',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('member_sign_ins_at_idx').on(t.at)],
)

/** One row per member and UTC day with a signed-in request; `lastAt` moves on at most once an hour. */
export const memberActivityDays = pgTable(
  'member_activity_days',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    firstAt: timestamp('first_at', { withTimezone: true }).notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'member_activity_days_pk', columns: [t.userId, t.day] }),
    index('member_activity_days_day_idx').on(t.day),
    index('member_activity_days_last_at_idx').on(t.lastAt),
  ],
)

/** The server's own errors (HTTP 5xx answers) per UTC day. */
export const serverErrorDays = pgTable(
  'server_error_days',
  {
    day: date('day').primaryKey(),
    count: integer('count').notNull(),
  },
  (t) => [check('server_error_days_count_check', sql`${t.count} >= 0`)],
)
