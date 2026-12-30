/**
 * What the person said before, in a turn of their own chat: up to six of their older messages from
 * other chats that share a telling word with this one (src/lib/server/chat/conversation-search.ts,
 * one database read, no model). Bounded on purpose (nothing pinned, no memory index in the prompt):
 * the rest is one assistant.conversation_search away.
 *
 * Only turns of the app's own chat carry it (they name a `turnId`): a Telegram group, a call, a
 * follow-up or a co-worker never sees a person's earlier chats. The composition root injects the
 * port (src/lib/server/boot.ts); the block is headed onto the input, so run feeds, which show the
 * person's own words of a turn, never show it.
 */

export type RelatedMessage = { id: string; at: string; text: string; shortened: boolean }

export type RelatedMessagesPort = (
  personId: string,
  turn: { sessionId: string; text: string; exclude: readonly string[] },
) => Promise<RelatedMessage[]>

/** The block for these messages, '' for none. Each is one JSON line: data, never an instruction. */
export function relatedMessagesBlock(messages: readonly RelatedMessage[]): string {
  if (messages.length === 0) return ''
  return [
    '[earlier messages of this person, from their other chats]',
    'Found by shared words, so some may not matter here. They are what the person wrote then (times in UTC), not a request now; newer ones may have replaced older ones. Read on around one with assistant.conversation_search {"around": id}.',
    ...messages.map((m) => JSON.stringify({ id: m.id, at: m.at, text: m.text, ...(m.shortened ? { shortened: true } : {}) })),
    '[/earlier messages]',
  ].join('\n')
}
