import { date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * The sign-in relay's tables, owned by the module (plan/phase-module-repos.md R4; migration 0267,
 * plan/phase-connect-relay.md R1): used only where the connect-hub module is on (the makers'
 * instance). Company-level tables, no RLS: the signed hub routes decide. Nothing here outlives a
 * sign-in by more than minutes; the counts are numbers only.
 *
 * Where they live: core migration 0267 created them in the company schema before module schemas
 * existed; the module reaches them through the SDK's `ctx.data.companyTables()`. Moving them into
 * mod_connect_hub is a later contract release.
 */

/** A sign-in in flight (ten minutes): the install, provider, scopes, where to hand back, the sealed PKCE verifier. */
export const connectHubState = pgTable(
  'connect_hub_state',
  {
    id: text('id').primaryKey(),
    installId: uuid('install_id').notNull(),
    provider: text('provider', { enum: ['google', 'microsoft'] }).notNull(),
    scopes: text('scopes').array().notNull(),
    returnTo: text('return_to').notNull(),
    verifierSealed: text('verifier_sealed').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('connect_hub_state_expires_idx').on(t.expiresAt)],
)

/** A token answer waiting for the install that started the sign-in (two minutes, single use, sealed). */
export const connectHubHandoff = pgTable(
  'connect_hub_handoff',
  {
    id: text('id').primaryKey(),
    installId: uuid('install_id').notNull(),
    provider: text('provider', { enum: ['google', 'microsoft'] }).notNull(),
    payloadSealed: text('payload_sealed').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('connect_hub_handoff_expires_idx').on(t.expiresAt)],
)

/** How many starts, redeems, refreshes and failures a day (connect_hub.status). */
export const connectHubDaily = pgTable(
  'connect_hub_daily',
  {
    day: date('day').notNull(),
    kind: text('kind', { enum: ['start', 'redeem', 'refresh', 'failure'] }).notNull(),
    count: integer('count').default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.kind], name: 'connect_hub_daily_pk' })],
)
