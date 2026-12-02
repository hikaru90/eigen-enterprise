import { jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'

/** One tool of a background run's recorded surface (re-registered on reopen). */
export type DurableRunToolRecord = {
  name: string
  description: string
  parametersJsonSchema: Record<string, unknown>
}

/**
 * Durable agent conversation index (plan/phase-durable.md D7) — Postgres keeps
 * the index, pi-durable's SQLite file keeps the transcript. Company-level
 * (kernel-side, no RLS like all kernel tables): maps conversation keys
 * ("<agentId>:<sessionId>") to pi-durable conversation ids and carries the
 * pi.provider sessionId — the crash-safe attribution key every gateway model
 * call resolves back to `llm_user_id`. pi-durable ids are branded bigints —
 * stored as text. Consumed only by src/lib/server/agent/conversation-index.
 */
export const durableConversations = pgTable('durable_conversations', {
  id: serial('id').primaryKey(),
  conversationKey: text('conversation_key').notNull().unique(),
  agentId: text('agent_id').notNull(),
  llmUserId: text('llm_user_id').notNull(),
  /** What this conversation's model calls are for (AiTaskId, 0190); written by every dispatch. */
  task: text('task'),
  piConversationId: text('pi_conversation_id').notNull(),
  providerSessionId: text('provider_session_id').notNull().unique(),
  /**
   * The principal a BACKGROUND run's tools execute as (migration 0103). NULL
   * for chat conversations: their resumed tool calls report not_run.
   */
  runPrincipalId: text('run_principal_id'),
  /** A background run's tool surface (NULL for chat rows). */
  runTools: jsonb('run_tools').$type<DurableRunToolRecord[]>(),
  /**
   * The name the owning member gave the conversation (migration 0143). NULL
   * until they rename it; derived titles are computed at read time and never
   * written here, so a member's name is never overwritten automatically.
   */
  userTitle: text('user_title'),
  /**
   * The name the model wrote for a chat from what it contains (migration 0218, wish 7cab338c):
   * after the first exchange and after each compaction. Shown only while user_title is NULL.
   */
  aiTitle: text('ai_title'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
