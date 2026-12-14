import { relations, sql } from 'drizzle-orm'
import {
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export const userAccountKindEnum = ['production', 'harness'] as const
export type UserAccountKind = (typeof userAccountKindEnum)[number]

/** Who a user row is: a person, or an AI co-worker (migration 0170). */
export const userKindEnum = ['human', 'coworker'] as const
export type UserKind = (typeof userKindEnum)[number]

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    firstName: text('first_name'),
    lastName: text('last_name'),
    /** The profile picture's bytes (SHA-256, 0113); `image` is the route serving them. NULL = no picture yet. */
    avatarSha256: text('avatar_sha256'),
    onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
    /** Company role (see $lib/server/auth/user-role): exactly one owner (unique index below). */
    role: text('role', { enum: ['owner', 'admin', 'member'] })
      .default('member')
      .notNull(),
    accountKind: text('account_kind', { enum: userAccountKindEnum })
      .default('production')
      .notNull(),
    /**
     * A person ('human') or an AI co-worker ('coworker', 0170, plan/phase-ai-coworkers.md §3).
     * A co-worker never signs in (no account row; auth refuses its session) and is always a member.
     */
    kind: text('kind', { enum: userKindEnum }).default('human').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (t) => [
    uniqueIndex('user_single_owner')
      .on(t.role)
      .where(sql`${t.role} = 'owner'`),
  ],
)

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_userId_idx').on(table.userId)],
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index('account_userId_idx').on(table.userId)],
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
)

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}))

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}))

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}))

/**
 * Member invites (Settings -> Members, members.invite). Only the SHA-256 of the
 * one-time token is stored; the link goes out once, by company mail.
 */
export const memberInvite = pgTable('member_invite', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  role: text('role', { enum: ['admin', 'member'] }).notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  invitedBy: text('invited_by').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Open join (migration 0167, plan/phase-demo-company.md D1): one row
 * ('company'); no row = off. When on, /signup on a claimed ee server lets a
 * verified email join as a member (Settings → Members, members.set_open_join).
 */
export const companyJoin = pgTable('company_join', {
  id: text('id').primaryKey().default('company'),
  openJoin: boolean('open_join').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Privacy mode (migration 0282, phase-privacy-mode.md P1/P2): one row ('company'); no row = off.
 * On: every human member not in `shownUserIds` is a hidden person, and no member email is shown
 * where people are listed or picked ($lib/server/privacy). Written by settings.privacy_mode_set.
 */
export const companyPrivacy = pgTable('company_privacy', {
  id: text('id').primaryKey().default('company'),
  privacyMode: boolean('privacy_mode').notNull(),
  shownUserIds: text('shown_user_ids').array().default(sql`'{}'::text[]`).notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * The company's default UI language (migration 0220, wish 1fa4af6f): one row
 * ('company'); no row = never chose. Set by the owner or an admin
 * (members.set_company_language); a member's own choice wins.
 */
export const companyLanguage = pgTable('company_language', {
  id: text('id').primaryKey().default('company'),
  locale: text('locale').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Accounts that joined through open join (migration 0167): like an accepted
 * invite, it means the person joined an existing company (no company
 * onboarding, see members/joined.ts) rather than founding one.
 */
export const memberOpenJoin = pgTable('member_open_join', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Login-free demo guest access (migration 0178, plan/phase-demo-company.md):
 * one row ('company'); no row = off. Takes effect only when the internal `demo`
 * module is active and `guest_user_id` is a human `member`.
 */
export const demoGuestAccess = pgTable('demo_guest_access', {
  id: text('id').primaryKey().default('company'),
  enabled: boolean('enabled').notNull(),
  guestUserId: text('guest_user_id').references(() => user.id, { onDelete: 'set null' }),
  aiCallsPerIp: integer('ai_calls_per_ip').default(2).notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Per-IP daily AI turn count for login-free demo visitors (migration 0178).
 * Stores only the SHA-256 hex digest of the visitor's IP, never the raw address.
 */
export const demoGuestAiUsage = pgTable(
  'demo_guest_ai_usage',
  {
    ipHash: text('ip_hash').notNull(),
    dayUtc: text('day_utc').notNull(),
    calls: integer('calls').default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.ipHash, t.dayUtc] })],
)

/** Claim tokens already used (by hash): a claim link works once, even if the owner row later vanished. */
export const claimConsumed = pgTable('claim_consumed', {
  tokenHash: text('token_hash').primaryKey(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Passkeys (WebAuthn) registered from Settings → Passkeys as a machine
 * credential (@better-auth/passkey, migration 0100). After a code sign-in the
 * browser's platform authenticator becomes the way back in — no code, no email.
 */
export const passkey = pgTable(
  'passkey',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull().unique(),
    counter: integer('counter').default(0).notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').default(false).notNull(),
    transports: text('transports'),
    aaguid: text('aaguid'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('passkey_user_idx').on(t.userId)],
)

/**
 * A person's backup (recovery) email (0217, Contribute 979cad5c): sign-in codes
 * can go there when the main mailbox is out of reach — only once verified
 * (verifiedAt) by a code sent to it. The pending code is a sha-256 hash.
 */
export const userBackupEmail = pgTable('user_backup_email', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  codeHash: text('code_hash'),
  codeExpiresAt: timestamp('code_expires_at', { withTimezone: true }),
  codeAttempts: integer('code_attempts').default(0).notNull(),
  codeSentAt: timestamp('code_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** A person's own light / dark / system choice (0221, wish 95027aca); no row = never chosen. */
export const userAppearance = pgTable('user_appearance', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  theme: text('theme', { enum: ['light', 'dark', 'system'] }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
