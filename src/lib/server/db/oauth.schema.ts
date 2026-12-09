import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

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
  },
  (t) => [uniqueIndex('oauth_grants_module_owner_provider_uniq').on(t.moduleId, t.ownerId, t.provider)],
)

/** A sign-in in flight (ten minutes): state → module, owner, provider, scopes, PKCE verifier, callback, return path. */
export const oauthStates = pgTable('oauth_states', {
  state: text('state').primaryKey(),
  moduleId: text('module_id').notNull(),
  ownerId: text('owner_id').notNull(),
  provider: text('provider', { enum: ['google', 'microsoft'] }).notNull(),
  scopes: text('scopes').array().notNull(),
  codeVerifier: text('code_verifier').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  returnTo: text('return_to').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
