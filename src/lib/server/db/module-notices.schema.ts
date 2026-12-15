import { index, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Bell notices from official modules (migration 0288, wish 82d4a652): what a module put into one
 * person's notification inbox (contracts/sdk/official/notifications.ts). `key` is the module's
 * idempotency key, unique per module and person. Company-level (no RLS), like notification_reads.
 */
export const moduleNotices = pgTable(
  'module_notices',
  {
    moduleId: text('module_id').notNull(),
    userId: text('user_id').notNull(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    href: text('href').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: 'module_notices_pk', columns: [t.moduleId, t.userId, t.key] }),
    index('module_notices_user_created_idx').on(t.userId, t.createdAt),
  ],
)
