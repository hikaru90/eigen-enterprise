import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Platform releases already announced to the owner and admins (migration 0207,
 * src/lib/server/updates/release-notice.ts): one row per release, so each new
 * release is pushed once. Company-level (no RLS).
 */
export const releaseNotices = pgTable('release_notices', {
  release: text('release').primaryKey(),
  version: text('version').notNull(),
  noticedAt: timestamp('noticed_at', { withTimezone: true }).defaultNow().notNull(),
})
