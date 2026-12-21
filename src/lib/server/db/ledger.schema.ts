import { sql } from 'drizzle-orm'
import { bigint, index, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * A0 · Ledger primitive (migration 0299, plan/phase-business-ledger.md §4.1): hash-chained,
 * append-only event ledgers. Triggers refuse UPDATE/DELETE/TRUNCATE on ledger_events and the
 * app role has those privileges revoked (C1). The actor is a snapshot, no FK to user (C8).
 * Only src/lib/server/ledger writes here (append.ts); nothing updates or deletes an event.
 */

export const ledgerEvents = pgTable(
  'ledger_events',
  {
    ledger: text('ledger').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    /** { id, kind, name } as they were when the event was appended. */
    actor: jsonb('actor').$type<{ id: string; kind: string; name: string }>().notNull(),
    kind: text('kind').notNull(),
    subjectId: text('subject_id'),
    payload: jsonb('payload').$type<unknown>().notNull().default(sql`'{}'::jsonb`),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    primaryKey({ name: 'ledger_events_pkey', columns: [t.ledger, t.seq] }),
    index('ledger_events_subject_idx').on(t.ledger, t.subjectId),
  ],
)

/** One row per ledger: the last appended seq (0 = empty) and hash (genesis = 64 zeros). Locked by every append. */
export const ledgerHeads = pgTable('ledger_heads', {
  ledger: text('ledger').primaryKey(),
  seq: bigint('seq', { mode: 'number' }).notNull(),
  hash: text('hash').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
