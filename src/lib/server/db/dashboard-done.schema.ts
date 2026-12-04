import { pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Needs-you check-off (migration 0238, wish 10323d4d): the items of a person's "Needs you" they
 * ticked off as handled or acknowledged (item key `<kind>:<id>`, $lib/dashboard/needs-you-done).
 * Hides the item for that person only; it decides nothing. Company-level (no RLS).
 */
export const dashboardDone = pgTable(
  'dashboard_done',
  {
    userId: text('user_id').notNull(),
    itemKey: text('item_key').notNull(),
    doneAt: timestamp('done_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ name: 'dashboard_done_pk', columns: [t.userId, t.itemKey] })],
)
