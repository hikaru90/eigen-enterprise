import { customType, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
})

/**
 * kernel.tool_search's vectors across restarts (migration 0303, src/lib/server/tool-vectors/store.ts):
 * one per embedding model and tool text. Derived data; no RLS policy, only the admin connection reads it.
 */
export const toolVector = pgTable('tool_vector', {
  /** SHA-256 of the embedding model and the tool's text. */
  key: text('key').primaryKey(),
  /** Little-endian float32. */
  vector: bytea('vector').notNull(),
  /** Last read or written (to the day); a row unused for 30 days is deleted. */
  usedAt: timestamp('used_at', { withTimezone: true }).defaultNow().notNull(),
})
