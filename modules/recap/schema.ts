import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * The daily recap's tables, owned by the module (plan/phase-module-repos.md R4): a member's recap
 * switch (no row = on), the company time zone for members without their own, and one row per member
 * per local day (the unique key makes a day's recap happen once, also across processes).
 * Company-level tables (no RLS), like notification_reads: the recap only reads and writes the
 * member's own rows.
 *
 * Where they live: core migration 0234 created them in the company schema before module schemas
 * existed, so every install already has them with their data; the module reaches them through the
 * SDK's `ctx.data.companyTables()`. member_id carries a foreign key to the core's "user" (ON DELETE
 * CASCADE, from 0234) that this file does not declare: a module never imports a core table. Moving
 * them into mod_recap is a later contract release (it needs the FK and the member cascade answered).
 * drizzle.config.ts reads this file too, so drizzle-kit keeps seeing the tables.
 */

export const recapMemberSettings = pgTable('recap_member_settings', {
  memberId: text('member_id').primaryKey(),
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
    memberId: text('member_id').notNull(),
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
