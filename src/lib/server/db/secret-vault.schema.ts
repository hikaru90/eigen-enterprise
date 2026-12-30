import { index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * Kept secrets (migrations 0313 and 0315, src/lib/server/secrets/vault.ts): a password or key someone wrote to the
 * assistant, or that a tool result carried, sealed. Chats and AI providers see only the reference
 * `secret://<kind>-<id>`. Its owner, the company's owner and admins, and the
 * people it is shared with can use it, nobody else (RLS, enable_rls.sql); the value goes into a
 * tool's own secret field, or to its owner or an admin who asks to see it.
 */
export const secretVault = pgTable(
  'secret_vault',
  {
    /** 12 hex characters of an HMAC of owner and value: the same secret found in a text is kept once per owner. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** The owner's own name for it (added in Settings); null for one taken out of a text. */
    label: text('label'),
    username: text('username'),
    /** The website or app it belongs to. */
    location: text('location'),
    /** Its short name, unique per owner: two accounts at one service (gmail-onni, gmail-ada). */
    slug: text('slug'),
    description: text('description'),
    /** User ids that may use it too. */
    sharedWith: text('shared_with').array().notNull().default([]),
    sealed: text('sealed').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('secret_vault_user_idx').on(t.userId, t.createdAt), uniqueIndex('secret_vault_slug_idx').on(t.userId, t.slug)],
)
