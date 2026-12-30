import { index, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * Kept secrets (migration 0312, src/lib/server/secrets/vault.ts): a password or key someone wrote to the
 * assistant, or that a tool result carried, sealed. Chats and AI providers see only the reference
 * `secret://<kind>-<id>`. Private to its owner (RLS on user_id, enable_rls.sql); the value has no way
 * out but a tool's own secret field.
 */
export const secretVault = pgTable(
  'secret_vault',
  {
    /** 12 hex characters of an HMAC of owner and value: the same secret is kept once per owner. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** The owner's own name for it (added in Settings); null for one taken out of a text. */
    label: text('label'),
    sealed: text('sealed').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('secret_vault_user_idx').on(t.userId, t.createdAt)],
)
