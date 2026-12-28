import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

/**
 * Operator notices from eigenEnterprise Cloud (migration 0307, Contract C; src/lib/server/cloud-notices/): one row
 * per Cloud notice, pulled by the operator's own server only. `createdAt` is Cloud's (the newest is the pull's
 * cursor). Company-level (no RLS): the bell shows them to the owner and admins.
 */
export const cloudNotices = pgTable(
  'cloud_notices',
  {
    cloudId: uuid('cloud_id').primaryKey(),
    tone: text('tone', { enum: ['good', 'problem'] }).notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    href: text('href').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('cloud_notices_created_idx').on(t.createdAt), check('cloud_notices_tone_check', sql`${t.tone} in ('good', 'problem')`)],
)
