import { and, eq, isNull } from 'drizzle-orm'
import { isAiTaskId, type AiTaskId } from '$lib/ai-usage/tasks'
import type { AppDatabase } from '$lib/server/db'
import { durableConversations, type DurableRunToolRecord } from '$lib/server/db/durable.schema'

export type { DurableRunToolRecord }

/**
 * Postgres index of durable agent conversations (plan/phase-durable.md D7).
 * Postgres keeps the index; pi-durable's SQLite file keeps the transcript. The
 * `provider_session_id` (the pi.provider doc's sessionId) is THE crash-safe
 * attribution key: every gateway model call carries it and resolves back to
 * the `llm_user_id` here, so billing survives process restarts. Per-user
 * secrets never enter the durable SQLite storage.
 */

export type DurableConversationRow = {
  id: number
  conversationKey: string
  agentId: string
  llmUserId: string
  /** What the conversation's model calls are for; null: a row from before tasks that no dispatch touched. */
  task: AiTaskId | null
  piConversationId: string
  providerSessionId: string
  /** The principal a background run's tools execute as; null for chat conversations. */
  runPrincipalId: string | null
  /** A background run's tool surface; null for chat conversations. */
  runTools: DurableRunToolRecord[] | null
  /** The owning member's own name for the conversation; null until they rename it. */
  userTitle: string | null
  /** The model-written name (wish 7cab338c); shown only while `userTitle` is null. */
  aiTitle: string | null
  createdAt: Date| null
  createdAt: Date
  updatedAt: Date
}

export type RecordDurableConversationInput = {
  /** `<agentId>:<sessionId>` — unique per (agent, chat session). */
  conversationKey: string
  agentId: string
  llmUserId: string
  task: AiTaskId
  /** pi-durable conversation id (branded bigint), stored as text. */
  piConversationId: string
  /** The pi.provider doc's sessionId — unique, the attribution key. */
  providerSessionId: string
  /** Background runs only: the principal its tools execute as (chat: omitted). */
  runPrincipalId?: string
  /** Background runs only: the tool surface to re-register on reopen. */
  runTools?: DurableRunToolRecord[]
}

/**
 * The store port the durable engine and the harness composition consume.
 * Implemented by `DbDurableConversationIndex` (Postgres) and
 * `InMemoryDurableConversationIndex` (tests).
 */
export type DurableConversationIndex = {
  recordConversation(
    input: RecordDurableConversationInput,
  ): Promise<DurableConversationRow>
  resolveByConversationKey(conversationKey: string): Promise<DurableConversationRow | undefined>
  resolveByProviderSession(providerSessionId: string): Promise<DurableConversationRow | undefined>
  resolveByPiConversationId(piConversationId: string): Promise<DurableConversationRow | undefined>
  listConversations(): Promise<DurableConversationRow[]>
  /** Set what the conversation's model calls are for. Not activity: `updated_at` stays. */
  setTask(id: number, task: AiTaskId): Promise<void>
  /** Stamp `updated_at` (activity). */
  touch(id: number): Promise<void>
  /** Set the member-chosen name. Not activity: `updated_at` stays. False when no such row. */
  setUserTitle(id: number, title: string): Promise<boolean>
  /**
   * Set the model-written name (wish 7cab338c). Never over a member's own name: the write only
   * lands while `user_title` is null. Not activity. False when no row took it.
   */
  setAiTitle(id: number, title: string): Promise<boolean>
}

function rowOf(record: typeof durableConversations.$inferSelect): DurableConversationRow {
  return {
    id: record.id,
    conversationKey: record.conversationKey,
    agentId: record.agentId,
    llmUserId: record.llmUserId,
    // An id this release does not know (written by a newer one) is no task: the next dispatch sets it.
    task: record.task !== null && isAiTaskId(record.task) ? record.task : null,
    piConversationId: record.piConversationId,
    providerSessionId: record.providerSessionId,
    runPrincipalId: record.runPrincipalId ?? null,
    runTools: record.runTools ?? null,
    userTitle: record.userTitle ?? null,
    aiTitle: record.aiTitle ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

export class DbDurableConversationIndex implements DurableConversationIndex {
  private readonly db: () => Promise<AppDatabase>

  /**
   * `db` returns the scoped drizzle handle (request-scoped inside the tenant
   * ALS, pooled otherwise) — the same lazy-handle pattern boot.ts uses for the
   * journey store. This table is company-level: no tenant session required.
   */
  constructor(db: () => Promise<AppDatabase>) {
    this.db = db
  }

  async recordConversation(input: RecordDurableConversationInput): Promise<DurableConversationRow> {
    const db = await this.db()
    try {
      const [record] = await db.insert(durableConversations).values(input).returning()
      if (!record) throw new Error('durable_conversations insert returned no row')
      return rowOf(record)
    } catch (err) {
      // Unique conversation_key: a concurrent dispatch of the same session won
      // the insert. Reconcile to the winner's row — both turns continue on ONE
      // pi-durable conversation (its inbox queues them). The loser's
      // created-but-never-submitted pi conversation is inert (no transcript).
      if (err instanceof Error && /durable_conversations_conversation_key_unique/.test(err.message)) {
        console.warn(
          `[durable] conversation key ${input.conversationKey} already recorded — reconciling to the existing row`,
        )
        const existing = await this.resolveByConversationKey(input.conversationKey)
        if (existing) return existing
      }
      throw err
    }
  }

  async resolveByConversationKey(key: string): Promise<DurableConversationRow | undefined> {
    const db = await this.db()
    const [record] = await db
      .select()
      .from(durableConversations)
      .where(eq(durableConversations.conversationKey, key))
      .limit(1)
    return record ? rowOf(record) : undefined
  }

  async resolveByProviderSession(sessionId: string): Promise<DurableConversationRow | undefined> {
    const db = await this.db()
    const [record] = await db
      .select()
      .from(durableConversations)
      .where(eq(durableConversations.providerSessionId, sessionId))
      .limit(1)
    return record ? rowOf(record) : undefined
  }

  async resolveByPiConversationId(piConversationId: string): Promise<DurableConversationRow | undefined> {
    const db = await this.db()
    const [record] = await db
      .select()
      .from(durableConversations)
      .where(eq(durableConversations.piConversationId, piConversationId))
      .limit(1)
    return record ? rowOf(record) : undefined
  }

  async listConversations(): Promise<DurableConversationRow[]> {
    const db = await this.db()
    const records = await db.select().from(durableConversations)
    return records.map(rowOf)
  }

  async setTask(id: number, task: AiTaskId): Promise<void> {
    const db = await this.db()
    await db.update(durableConversations).set({ task }).where(eq(durableConversations.id, id))
  }

  async touch(id: number): Promise<void> {
    const db = await this.db()
    await db
      .update(durableConversations)
      .set({ updatedAt: new Date() })
      .where(eq(durableConversations.id, id))
  }

  async setUserTitle(id: number, title: string): Promise<boolean> {
    const db = await this.db()
    const updated = await db
      .update(durableConversations)
      .set({ userTitle: title })
      .where(eq(durableConversations.id, id))
      .returning({ id: durableConversations.id })
    return updated.length > 0
  }

  async setAiTitle(id: number, title: string): Promise<boolean> {
    const db = await this.db()
    const updated = await db
      .update(durableConversations)
      .set({ aiTitle: title })
      .where(and(eq(durableConversations.id, id), isNull(durableConversations.userTitle)))
      .returning({ id: durableConversations.id })
    return updated.length > 0
  }
}

/** In-memory double (unit tests; the shape DB-backed agents see). */
export class InMemoryDurableConversationIndex implements DurableConversationIndex {
  private readonly rows = new Map<number, DurableConversationRow>()
  private nextId = 1

  async recordConversation(input: RecordDurableConversationInput): Promise<DurableConversationRow> {
    const existing = [...this.rows.values()].find(
      (row) => row.conversationKey === input.conversationKey,
    )
    if (existing) return existing
    const row: DurableConversationRow = {
      id: this.nextId++,
      ...input,
      runPrincipalId: input.runPrincipalId ?? null,
      runTools: input.runTools ?? null,
      userTitle: null,
      aiTitle: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    this.rows.set(row.id, row)
    return row
  }

  async resolveByConversationKey(key: string): Promise<DurableConversationRow | undefined> {
    return [...this.rows.values()].find((row) => row.conversationKey === key)
  }

  async resolveByProviderSession(sessionId: string): Promise<DurableConversationRow | undefined> {
    return [...this.rows.values()].find((row) => row.providerSessionId === sessionId)
  }

  async resolveByPiConversationId(piConversationId: string): Promise<DurableConversationRow | undefined> {
    return [...this.rows.values()].find((row) => row.piConversationId === piConversationId)
  }

  async listConversations(): Promise<DurableConversationRow[]> {
    return [...this.rows.values()].sort((a, b) => a.id - b.id)
  }

  async setTask(id: number, task: AiTaskId): Promise<void> {
    const row = this.rows.get(id)
    if (!row) throw new Error(`unknown durable conversation row: ${id}`)
    row.task = task
  }

  async touch(id: number): Promise<void> {
    const row = this.rows.get(id)
    if (!row) throw new Error(`unknown durable conversation row: ${id}`)
    row.updatedAt = new Date()
  }

  async setUserTitle(id: number, title: string): Promise<boolean> {
    const row = this.rows.get(id)
    if (!row) return false
    row.userTitle = title
    return true
  }

  async setAiTitle(id: number, title: string): Promise<boolean> {
    const row = this.rows.get(id)
    if (!row || row.userTitle !== null) return false
    row.aiTitle = title
    return true
  }
}
