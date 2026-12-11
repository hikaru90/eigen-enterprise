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
 * existed; the host adopts them into mod_recap with their data when it provisions the module
 * (src/lib/server/module-db-adopt.ts), leaving a compatibility view in the company schema for a
 * rollback to an older core. The module reaches them on its own connection (`ctx.data.db()`,
 * search_path mod_recap, so the names here stay unqualified). A member's rows are deleted by the
 * module's `lifecycle.memberRemoved` (official.ts). member_id still carries 0234's foreign key to
 * the core's "user" (ON DELETE CASCADE), undeclared here (a module never imports a core table); the
 * next release's `-- ee:contract` step drops it (drizzle/next-release/). recap_company_settings.
 * updated_by is a member id without a foreign key (no cascade before either): it stays when that
 * member leaves. drizzle.config.ts reads this file too, so drizzle-kit keeps seeing the tables.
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
