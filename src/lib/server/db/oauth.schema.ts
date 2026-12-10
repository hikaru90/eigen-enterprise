import { sql } from 'drizzle-orm'
import { check, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * The host OAuth service (migration 0255, plan/phase-seo-modules.md S5). Company-level tables (no
 * RLS): the service decides who reaches what (a module only its own grants, src/lib/server/oauth).
 */

/** One module's sealed access to one owner's account at one provider. */
export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    moduleId: text('module_id').notNull(),
    ownerId: text('owner_id').notNull(),
    provider: text('provider', { enum: ['google', 'microsoft'] }).notNull(),
    scopes: text('scopes').array().notNull(),
    accountEmail: text('account_email'),
    refreshTokenSealed: text('refresh_token_sealed').notNull(),
    accessTokenSealed: text('access_token_sealed'),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** own = the company's app · relay = the makers' sign-in relay (migration 0267, plan/phase-connect-relay.md §4). */
    via: text('via', { enum: ['own', 'relay'] }).notNull().default('own'),
  },
  (t) => [
    uniqueIndex('oauth_grants_module_owner_provider_uniq').on(t.moduleId, t.ownerId, t.provider),
    check('oauth_grants_via_check', sql`${t.via} in ('own', 'relay')`),
  ],
)

/** A sign-in in flight (ten minutes): state → module, owner, provider, scopes, PKCE verifier, callback, return path. */
export const oauthStates = pgTable(
  'oauth_states',
  {
    state: text('state').primaryKey(),
    moduleId: text('module_id').notNull(),
    ownerId: text('owner_id').notNull(),
    provider: text('provider', { enum: ['google', 'microsoft'] }).notNull(),
    scopes: text('scopes').array().notNull(),
    codeVerifier: text('code_verifier').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    returnTo: text('return_to').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Which callback may finish it (migration 0267): own = the provider's, relay = the relay's handoff. */
    via: text('via', { enum: ['own', 'relay'] }).notNull().default('own'),
  },
  (t) => [check('oauth_states_via_check', sql`${t.via} in ('own', 'relay')`)],
)

/**
 * The company's OAuth client per provider as an admin pasted it in Settings → Sign-in apps
 * (migration 0265). The secret is sealed (src/lib/server/oauth/seal.ts appSeal); the env
 * (`ee secret set os`) is the server-side alternative, see src/lib/server/oauth/providers.ts.
 */
export const oauthApp = pgTable('oauth_app', {
  provider: text('provider', { enum: ['google', 'microsoft'] }).primaryKey(),
  clientId: text('client_id').notNull(),
  clientSecretSealed: text('client_secret_sealed').notNull(),
  /** Microsoft only: `common` or the directory (tenant) id. */
  tenant: text('tenant'),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
