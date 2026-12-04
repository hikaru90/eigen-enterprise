import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'
import { chatSession } from './brain.schema'

/**
 * The assistant's scheduled follow-ups (migration 0217, wish 8ec921d9): a promise to come
 * back to the person ("I'll tell you when the deploy is done") made real. At `dueAt` the
 * assistant runs `checkText` in the chat it was promised in; the reply lands there and the
 * person is notified. Private to the person (RLS on user_id, enable_rls.sql).
 */
export const followUpStatuses = ['pending', 'running', 'delivered', 'failed', 'cancelled'] as const
export type FollowUpStatus = (typeof followUpStatuses)[number]

export const assistantFollowUps = pgTable(
  'assistant_follow_ups',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').notNull(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSession.id, { onDelete: 'cascade' }),
    /** What the assistant checks and reports when it comes back, in its own words. */
    checkText: text('check_text').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    status: text('status', { enum: followUpStatuses }).default('pending').notNull(),
    firedAt: timestamp('fired_at', { withTimezone: true }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('assistant_follow_ups_due_idx').on(t.status, t.dueAt),
    index('assistant_follow_ups_user_idx').on(t.userId, t.createdAt),
  ],
)
