import { and, eq, sql } from 'drizzle-orm'
import { sessionIdOfConversationKey } from '$lib/kernel/engines/durable'
import type { CompactedConversation } from '$lib/server/agent/durable-harness'

/**
 * Wish e4b3ffab: when a chat's older turns were summarized for the model, the person sees a
 * quiet marker in that chat. The full transcript stays stored and visible — the marker only
 * says that from here on the model works from a summary of what came before.
 * The stored text is for reads without the UI (CLI, assistant_conversation_get); the chat
 * renders the variant in the reader's language.
 */
export const COMPACTION_MARKER_VARIANT = 'context_compacted'
const MARKER_TEXT = 'Earlier messages summarized'

export function compactionMarkerValues(input: { sessionId: string; userId: string }) {
  return {
    sessionId: input.sessionId,
    userId: input.userId,
    role: 'assistant' as const,
    content: MARKER_TEXT,
    metadata: { variant: COMPACTION_MARKER_VARIANT },
  }
}

/** Writes the marker into the conversation's chat session; `not_a_chat` when it has none (gateway, background run). */
export async function writeCompactionMarker(
  conversation: CompactedConversation,
): Promise<'marked' | 'not_a_chat'> {
  const sessionId = sessionIdOfConversationKey(conversation.agentId, conversation.conversationKey)
  const { withDbUser } = await import('$lib/server/db')
  const { chatMessage, chatSession } = await import('$lib/server/db/brain.schema')
  return withDbUser(conversation.llmUserId, async (db) => {
    const [session] = await db
      .select({ id: chatSession.id })
      .from(chatSession)
      .where(
        and(
          sql`${chatSession.id}::text = ${sessionId}`,
          eq(chatSession.userId, conversation.llmUserId),
        ),
      )
      .limit(1)
    if (!session) return 'not_a_chat'
    await db
      .insert(chatMessage)
      .values(compactionMarkerValues({ sessionId: session.id, userId: conversation.llmUserId }))
    return 'marked'
  })
}
