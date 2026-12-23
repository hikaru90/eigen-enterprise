import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Platform releases already announced (migrations 0207, 0304,
 * src/lib/server/updates/release-notice.ts): one row per release, so each new
 * release is pushed once. `installs_at`: when the hosting installs it by itself; null = a
 * self-hosted server's notice. `withdrawn_at`: it no longer holds; null = open. Company-level (no RLS).
 */
export const releaseNotices = pgTable('release_notices', {
  release: text('release').primaryKey(),
  version: text('version').notNull(),
  noticedAt: timestamp('noticed_at', { withTimezone: true }).defaultNow().notNull(),
  installsAt: timestamp('installs_at', { withTimezone: true }),
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
})
