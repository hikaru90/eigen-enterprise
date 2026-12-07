import { sql } from 'drizzle-orm'
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { OpenStatus, SecurityCheckId, SecurityEvent, SecurityStatus } from '$lib/security/types'
import type { CheckItem } from '$lib/server/security/checks'

/**
 * Settings → Security (migration 0253): the last result per check, the history of findings and the
 * daily run's one row. Company-level (no RLS); src/lib/server/security is the only reader and writer.
 */
const at = (name: string) => timestamp(name, { withTimezone: true })

export const securityCheck = pgTable(
  'security_check',
  {
    checkId: text('check_id').$type<SecurityCheckId>().primaryKey(),
    status: text('status').$type<SecurityStatus>().notNull(),
    code: text('code').notNull(),
    params: jsonb('params').$type<Record<string, string | number>>().notNull(),
    items: jsonb('items').$type<CheckItem[]>().notNull(),
    checkedAt: at('checked_at').notNull(),
    /** The finding as last seen: `unknown` runs leave it alone. */
    openStatus: text('open_status').$type<OpenStatus>(),
    openKeys: text('open_keys').array().notNull().default([]),
    openSince: at('open_since'),
    acceptedAt: at('accepted_at'),
    acceptedBy: text('accepted_by'),
    acceptedNote: text('accepted_note'),
    /** The critical things admins were already told about, until the finding is resolved. */
    notifiedKeys: text('notified_keys').array().notNull().default([]),
    notifiedAt: at('notified_at'),
  },
  (t) => [
    check('security_check_status_check', sql`${t.status} in ('ok', 'attention', 'critical', 'unknown')`),
    check('security_check_open_check', sql`${t.openStatus} is null or ${t.openStatus} in ('attention', 'critical')`),
    check(
      'security_check_accepted_check',
      sql`${t.acceptedAt} is null or (${t.acceptedBy} is not null and ${t.acceptedNote} is not null and ${t.openStatus} is not null)`,
    ),
  ],
)

export const securityHistory = pgTable(
  'security_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    checkId: text('check_id').$type<SecurityCheckId>().notNull(),
    event: text('event').$type<SecurityEvent>().notNull(),
    status: text('status').$type<OpenStatus>().notNull(),
    byUser: text('by_user'),
    note: text('note'),
    at: at('at').notNull(),
  },
  (t) => [
    index('security_history_at_idx').on(t.at),
    check('security_history_event_check', sql`${t.event} in ('appeared', 'worse', 'changed', 'resolved', 'accepted', 'accept_undone')`),
    check('security_history_status_check', sql`${t.status} in ('attention', 'critical')`),
  ],
)

export const securityRun = pgTable(
  'security_run',
  {
    id: text('id').primaryKey().default('company'),
    /** A run is going on (a lease: src/lib/server/security/store.ts). */
    runningSince: at('running_since'),
    finishedAt: at('finished_at'),
  },
  (t) => [check('security_run_single', sql`${t.id} = 'company'`)],
)
