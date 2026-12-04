import { and, eq, sql } from 'drizzle-orm'
import { sanitizeFinalAnswerText } from '$lib/chat/chat-stream-types'
import { sessionIdOfConversationKey } from '$lib/kernel/engines/durable'
import type { ResumedChatTurn } from '$lib/server/agent/durable-harness'
import { withDbUser } from '$lib/server/db'
import { chatMessage, chatSession } from '$lib/server/db/brain.schema'
import { emptyReplySentence } from '$lib/server/llm/empty-reply'

/**
 * D9 (plan/phase-durable.md): the chat endpoint writes chat_message rows around
 * a live dispatch. When the server died mid-turn, pi-durable still finishes the
 * turn after the restart — but the request that would have written its bubble
 * is gone. The harness hands such a resumed, settled chat turn here, and its
 * reply is written into the chat session under the chat user's RLS session.
 *
 * Idempotent: keyed on the durable answer (`chat_message.durable_answer_key`,
 * unique), so a re-delivered turn never writes a second bubble.
 *
 * `not_a_chat`: the conversation's session is not a chat session of that user
 * (e.g. a Telegram gateway session) — there is no chat bubble to mirror.
 */
export async function mirrorResumedChatTurn(
  turn: ResumedChatTurn,
): Promise<'mirrored' | 'duplicate' | 'not_a_chat'> {
  const sessionId = sessionIdOfConversationKey(turn.agentId, turn.conversationKey)
  return withDbUser(turn.llmUserId, async (db) => {
    const [session] = await db
      .select({ id: chatSession.id })
      .from(chatSession)
      .where(
        and(sql`${chatSession.id}::text = ${sessionId}`, eq(chatSession.userId, turn.llmUserId)),
      )
      .limit(1)
    if (!session) return 'not_a_chat'
    const content = sanitizeFinalAnswerText(
      turn.reply.trim().length > 0 ? turn.reply : emptyReplySentence('no_text'),
    )
    const inserted = await db
      .insert(chatMessage)
      .values({
        sessionId: session.id,
        userId: turn.llmUserId,
        role: 'assistant',
        content,
        durableAnswerKey: turn.answerKey,
      })
      .onConflictDoNothing({ target: chatMessage.durableAnswerKey })
      .returning({ id: chatMessage.id })
    return inserted.length > 0 ? 'mirrored' : 'duplicate'
  })
}

/** The chat_message variant of the quiet "older messages were summarized" marker (wish e4b3ffab). */
export const COMPACTION_MARKER_VARIANT = 'compaction'

/**
 * Wish e4b3ffab: the place in a chat where the agent's context was compacted. The transcript
 * keeps every message; this row only marks where older turns became a summary for the model.
 * The summary itself is the model's context, not a chat bubble. `not_a_chat`: the
 * conversation's session is no chat session of that user (nothing to mark).
 */
export async function markChatCompaction(conversation: {
  conversationKey: string
  agentId: string
  llmUserId: string
}): Promise<'marked' | 'not_a_chat'> {
  const sessionId = sessionIdOfConversationKey(conversation.agentId, conversation.conversationKey)
  return withDbUser(conversation.llmUserId, async (db) => {
    const [session] = await db
      .select({ id: chatSession.id })
      .from(chatSession)
      .where(
        and(sql`${chatSession.id}::text = ${sessionId}`, eq(chatSession.userId, conversation.llmUserId)),
      )
      .limit(1)
    if (!session) return 'not_a_chat'
    await db.insert(chatMessage).values({
      sessionId: session.id,
      userId: conversation.llmUserId,
      role: 'assistant',
      content: '',
      metadata: { variant: COMPACTION_MARKER_VARIANT },
    })
    return 'marked'
  })
}

/**
 * Whether a durable conversation is one of its person's assistant chats (a chat_session row of
 * theirs), as opposed to e.g. a co-worker thread or a Telegram session. Structural: the row exists.
 */
export async function isAssistantChat(conversation: {
  conversationKey: string
  agentId: string
  llmUserId: string
}): Promise<boolean> {
  const sessionId = sessionIdOfConversationKey(conversation.agentId, conversation.conversationKey)
  return withDbUser(conversation.llmUserId, async (db) => {
    const [session] = await db
      .select({ id: chatSession.id })
      .from(chatSession)
      .where(
        and(sql`${chatSession.id}::text = ${sessionId}`, eq(chatSession.userId, conversation.llmUserId)),
      )
      .limit(1)
    return session !== undefined
  })
}
