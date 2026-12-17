import type { DueFollowUp, FollowUpDispatchDeps } from './follow-ups'
import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { sanitizeFinalAnswerText } from '$lib/chat/chat-stream-types'
import { durableConversationKey } from '$lib/kernel/engines/durable'
import { assistantFollowUps, type FollowUpStatus } from '$lib/server/db/follow-ups.schema'
import { followUpTurnInput } from './follow-ups'

/**
 * The live side of the assistant's follow-ups (follow-ups.ts): the person's own rows under
 * their RLS session, the due scan with the admin connection (like reminder alarms), the
 * check as a brain dispatch as that person, the reply into chat_message, and the push.
 */

export type FollowUpRow = {
  id: string
  sessionId: string
  checkText: string
  dueAt: string
  status: FollowUpStatus
  firedAt: string | null
  error: string | null
  createdAt: string
}

function rowOut(r: typeof assistantFollowUps.$inferSelect): FollowUpRow {
  return {
    id: r.id,
    sessionId: r.sessionId,
    checkText: r.checkText,
    dueAt: r.dueAt.toISOString(),
    status: r.status,
    firedAt: r.firedAt ? r.firedAt.toISOString() : null,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
  }
}

export type FollowUpStore = {
  /** Fails loud when the chat session is not the person's own. */
  schedule(
    userId: string,
    input: { agentId: string; sessionId: string; checkText: string; dueAt: Date },
  ): Promise<FollowUpRow>
  list(userId: string): Promise<FollowUpRow[]>
  /** Cancels a pending follow-up; false when there is no pending one with that id. */
  cancel(userId: string, id: string): Promise<boolean>
}

export function liveFollowUpStore(): FollowUpStore {
  return {
    async schedule(userId, input) {
      const { withDbUser } = await import('$lib/server/db')
      const { chatSession } = await import('$lib/server/db/brain.schema')
      return withDbUser(userId, async (db) => {
        const [session] = await db
          .select({ id: chatSession.id })
          .from(chatSession)
          .where(and(eq(chatSession.id, input.sessionId), eq(chatSession.userId, userId)))
          .limit(1)
        if (!session) throw new Error(`chat ${input.sessionId} is not one of your own chats`)
        const [row] = await db
          .insert(assistantFollowUps)
          .values({ id: randomUUID(), userId, ...input })
          .returning()
        return rowOut(row!)
      })
    },
    async list(userId) {
      const { withDbUser } = await import('$lib/server/db')
      return withDbUser(userId, async (db) =>
        (
          await db
            .select()
            .from(assistantFollowUps)
            .where(eq(assistantFollowUps.userId, userId))
            .orderBy(desc(assistantFollowUps.createdAt))
            .limit(50)
        ).map(rowOut),
      )
    },
    async cancel(userId, id) {
      const { withDbUser } = await import('$lib/server/db')
      return withDbUser(userId, async (db) => {
        const updated = await db
          .update(assistantFollowUps)
          .set({ status: 'cancelled' })
          .where(
            and(
              eq(assistantFollowUps.id, id),
              eq(assistantFollowUps.userId, userId),
              eq(assistantFollowUps.status, 'pending'),
            ),
          )
          .returning({ id: assistantFollowUps.id })
        return updated.length > 0
      })
    },
  }
}

export async function liveFollowUpDispatchDeps(): Promise<FollowUpDispatchDeps> {
  const [{ createAdminSql }, { withDbUser }, { chatMessage }, { sendPushToUser }] =
    await Promise.all([
      import('$lib/server/job-queue/admin-db'),
      import('$lib/server/db'),
      import('$lib/server/db/brain.schema'),
      import('$lib/server/push/send'),
    ])
  return {
    async claimDue(now) {
      const sql = createAdminSql(1)
      try {
        const rows = await sql<
          Array<{
            id: string
            user_id: string
            agent_id: string
            session_id: string
            check_text: string
            created_at: Date
          }>
        >`UPDATE assistant_follow_ups SET status = 'running'
          WHERE status = 'pending' AND due_at <= ${now}
          RETURNING id, user_id, agent_id, session_id, check_text, created_at`
        return rows.map((r): DueFollowUp => ({
          id: r.id,
          userId: r.user_id,
          agentId: r.agent_id,
          sessionId: r.session_id,
          checkText: r.check_text,
          createdAt: new Date(r.created_at),
        }))
      } finally {
        await sql.end()
      }
    },
    async runCheck(followUp) {
      const [{ bootApp }, { personFor }] = await Promise.all([
        import('$lib/server/boot'),
        import('$lib/server/auth/user-role'),
      ])
      const person = await personFor(followUp.userId)
      if (!person)
        throw new Error(`${followUp.userId} is no longer a member — no one to follow up with`)
      const boot = await bootApp()
      return boot.orchestrator.runtime.dispatch(
        followUp.agentId,
        followUp.sessionId,
        followUpTurnInput(followUp),
        { stream: () => {}, surfaceEvent: () => {} },
        // App-made turn: no owner words in it.
        { person, ownerText: '' },
      )
    },
    async writeReply(followUp, reply) {
      await withDbUser(followUp.userId, (db) =>
        db.insert(chatMessage).values({
          sessionId: followUp.sessionId,
          userId: followUp.userId,
          role: 'assistant',
          content: sanitizeFinalAnswerText(reply),
          metadata: { followUpId: followUp.id },
        }),
      )
    },
    async chatUrl(followUp) {
      const { DbDurableConversationIndex } = await import('$lib/server/agent/conversation-index')
      const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
      const index = new DbDurableConversationIndex(
        async () => appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql),
      )
      const row = await index.resolveByConversationKey(
        durableConversationKey(followUp.agentId, followUp.sessionId),
      )
      if (!row) throw new Error(`the chat of follow-up ${followUp.id} has no conversation`)
      return `/assistant/${row.id}`
    },
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    async notify(userId, payload) {
      const r = await withDbUser(userId, () => sendPushToUser(userId, payload))
      if (r.sent === 0)
        throw new Error(`No device took the push (${r.failed} failed: ${r.errors.join('; ')}).`)
    },
    async finish(id, outcome) {
      const sql = createAdminSql(1)
      try {
        await sql`UPDATE assistant_follow_ups
          SET status = ${outcome.status}, fired_at = now(), error = ${outcome.status === 'failed' ? outcome.error : null}
          WHERE id = ${id}`
      } finally {
        await sql.end()
      }
    },
  }
}
