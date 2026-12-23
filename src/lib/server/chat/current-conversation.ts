import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { PersistedChatMessage } from '$lib/chat/normalize-messages'
import type { getDb } from '$lib/server/db'
import { chatMessage, chatSession } from '$lib/server/db/brain.schema'
import { kernelApprovals } from '$lib/server/db/kernel.schema'
import { liveTranscriptRows } from './turn-edit'

export type CurrentConversation = {
  /** The user's current nucleus chat session (null until they first chat). */
  sessionId: string | null
  /** Persisted rows of that session, oldest first (chat_message is the source of truth). */
  messages: PersistedChatMessage[]
}

/**
 * The nucleus chat's current conversation: the user's most recently created
 * 'default'-mode chat_session (the page keeps continuing it, so it stays the
 * newest) plus its stored messages. handleAgentChatPost already writes every
 * user turn, assistant turn and onboarding hand-off reply into chat_message;
 * this is the read side the page load uses.
 */
export async function loadCurrentConversation(
  db: ReturnType<typeof getDb>,
  userId: string,
): Promise<CurrentConversation> {
  const [session] = await db
    .select({ id: chatSession.id })
    .from(chatSession)
    .where(and(eq(chatSession.userId, userId), eq(chatSession.mode, 'default')))
    .orderBy(desc(chatSession.createdAt))
    .limit(1)
  if (!session) return { sessionId: null, messages: [] }
  return loadConversationOfSession(db, userId, session.id)
}

/**
 * One of the person's own chat sessions, as the chat shows it (opening a past
 * conversation from History, wish b1790492). Only rows the person owns are read.
 */
export async function loadConversationOfSession(
  db: ReturnType<typeof getDb>,
  userId: string,
  sessionId: string,
): Promise<CurrentConversation & { sessionId: string }> {
  const session = { id: sessionId }
  const rows = await db
    .select({
      id: chatMessage.id,
      role: chatMessage.role,
      content: chatMessage.content,
      metadata: chatMessage.metadata,
    })
    .from(chatMessage)
    .where(and(eq(chatMessage.sessionId, session.id), eq(chatMessage.userId, userId)))
    .orderBy(asc(chatMessage.createdAt))

  // Turns the person edited and sent again stay in storage as history; the
  // chat shows the conversation as the model now sees it (turn-edit.ts).
  const live = liveTranscriptRows(
    rows.map((r) => ({ ...r, metadata: (r.metadata as Record<string, unknown> | null) ?? null })),
  )
  return {
    sessionId: session.id,
    messages: live.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      metadata: r.metadata,
    })),
  }
}

/** The person's own chat session whose approval card carries this request; null: raised elsewhere. */
export async function sessionOfApproval(
  db: ReturnType<typeof getDb>,
  userId: string,
  approvalId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ sessionId: chatMessage.sessionId })
    .from(chatMessage)
    .where(
      and(eq(chatMessage.userId, userId), sql`${chatMessage.metadata}->>'approvalId' = ${approvalId}`),
    )
    .orderBy(desc(chatMessage.createdAt))
    .limit(1)
  return row?.sessionId ?? null
}

/**
 * Current kernel status of the approval requests behind the transcript's
 * approval cards (page load: pending cards keep their Approve / Deny buttons,
 * decided ones show the decision). Ids missing from the result are not
 * decidable from the page.
 */
export async function loadApprovalStatuses(
  db: ReturnType<typeof getDb>,
  approvalIds: string[],
): Promise<Record<string, 'pending' | 'approved' | 'denied'>> {
  if (approvalIds.length === 0) return {}
  const rows = await db
    .select({ id: kernelApprovals.id, status: kernelApprovals.status })
    .from(kernelApprovals)
    .where(inArray(kernelApprovals.id, approvalIds))
  return Object.fromEntries(rows.map((r) => [r.id, r.status]))
}

/**
 * Pending kernel approval id per tool (newest wins). Cards saved before
 * approval cards carried an id are linked by the kernel's own key (tool name).
 */
export async function loadPendingApprovalsByTool(
  db: ReturnType<typeof getDb>,
): Promise<Record<string, string>> {
  const rows = await db
    .select({ id: kernelApprovals.id, tool: kernelApprovals.toolName })
    .from(kernelApprovals)
    .where(eq(kernelApprovals.status, 'pending'))
    .orderBy(asc(kernelApprovals.createdAt))
  return Object.fromEntries(rows.map((r) => [r.tool, r.id]))
}
