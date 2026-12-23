import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The platform releases this server has run, as each first booted (migration 0292,
 * src/lib/server/updates/upgrade-notice.ts): one row per version, so an upgrade is
 * told to the company once. `announced` is false for a fresh install's first version
 * (nobody to tell). `installed_release` (0304) is false where builds are installed from a
 * folder: the version moved along, no release was installed. Company-level (no RLS).
 */
export const upgradeNotices = pgTable('upgrade_notices', {
  version: text('version').primaryKey(),
  previousVersion: text('previous_version'),
  announced: boolean('announced').notNull(),
  noticedAt: timestamp('noticed_at', { withTimezone: true }).defaultNow().notNull(),
  installedRelease: boolean('installed_release').notNull().default(true),
})
