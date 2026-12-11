import { date, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { CONTRIBUTION_AREAS } from './published/wire'

/**
 * The central Contribute board's tables, owned by the module (plan/phase-module-repos.md R4): the
 * registered installs, the proposals they shared, the replay guard and the hourly request counts.
 * Company-level tables (no RLS) on the makers' instance only.
 *
 * Where they live: core migration 0137 created them in the company schema before module schemas
 * existed, so the makers' instance already has them with their data; the module reaches them through
 * the SDK's `ctx.data.companyTables()`. Moving them into mod_contribute_hub is a later contract
 * release (the module hub's tables join hub_installs).
 */

/** A registered install: the one identity every makers' hub authenticates (contribute-hub.install-auth). */
export const hubInstalls = pgTable('hub_installs', {
  installId: uuid('install_id').primaryKey(),
  publicKey: text('public_key').notNull(),
  appVersion: text('app_version').notNull(),
  registeredAt: timestamp('registered_at', { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
})

export const hubContributions = pgTable(
  'hub_contributions',
  {
    installId: uuid('install_id')
      .notNull()
      .references(() => hubInstalls.installId, { onDelete: 'cascade' }),
    remoteId: uuid('remote_id').notNull(),
    summary: text('summary').notNull(),
    language: text('language').notNull(),
    kind: text('kind', { enum: ['idea', 'bug', 'polish'] }).notNull(),
    area: text('area', { enum: CONTRIBUTION_AREAS }).notNull(),
    status: text('status', { enum: ['requested', 'in_progress', 'shipped', 'declined'] }).notNull(),
    score: integer('score').notNull(),
    appVersion: text('app_version').notNull(),
    createdDay: date('created_day').notNull(),
    shippedDay: date('shipped_day'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.installId, t.remoteId], name: 'hub_contributions_pk' })],
)

export const hubSeenSignatures = pgTable('hub_seen_signatures', {
  signatureHash: text('signature_hash').primaryKey(),
  seenAt: timestamp('seen_at', { withTimezone: true }).defaultNow().notNull(),
})

export const hubRequestCounts = pgTable(
  'hub_request_counts',
  {
    installId: uuid('install_id').notNull(),
    hour: timestamp('hour', { withTimezone: true }).notNull(),
    count: integer('count').default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.installId, t.hour], name: 'hub_request_counts_pk' })],
)
