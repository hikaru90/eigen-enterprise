import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * The daily recap (migration 0234, wish b91e73fa; modules/recap): a member's recap switch (no row =
 * on), the company time zone for members without their own, and one row per member per local day
 * (the unique key makes a day's recap happen once, also across processes). Company-level tables
 * (no RLS), like notification_reads: the recap only reads and writes the member's own rows.
 */

export const recapMemberSettings = pgTable('recap_member_settings', {
  memberId: text('member_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** One row, id 'company'; no row = the company set no time zone (members without their own get no recap). */
export const recapCompanySettings = pgTable(
  'recap_company_settings',
  {
    id: text('id').primaryKey().default('company'),
    timeZone: text('time_zone').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [check('recap_company_settings_one_row', sql`${t.id} = 'company'`)],
)

export const RECAP_DELIVERY_STATUSES = ['pending', 'sent', 'empty', 'failed'] as const

export const recapDeliveries = pgTable(
  'recap_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    memberId: text('member_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD in time_zone: the member's day this recap is for. */
    localDay: text('local_day').notNull(),
    timeZone: text('time_zone').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
    status: text('status').$type<(typeof RECAP_DELIVERY_STATUSES)[number]>().notNull(),
    /** The written recap (status sent); null otherwise. */
    body: text('body'),
    attempts: integer('attempts').notNull().default(1),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('recap_deliveries_member_day_uidx').on(t.memberId, t.localDay),
    index('recap_deliveries_member_created_idx').on(t.memberId, t.createdAt),
    check('recap_deliveries_status', sql`${t.status} IN ('pending', 'sent', 'empty', 'failed')`),
  ],
)
