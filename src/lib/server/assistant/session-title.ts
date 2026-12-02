import { extractChatContent } from '$lib/server/ontology/llm-json'

/** The longest name a conversation carries (the same limit as a manual rename). */
const TITLE_MAX = 120

export type SessionTitleInput = {
  userId: string
  sessionId: string
  /** The person's first message. */
  message: string
  /** The assistant's first reply. */
  reply: string
}

export type SessionTitleDeps = {
  /** A gateway chat completion (llmChatCompletion). */
  complete: (input: {
    userId: string
    task: 'assistant.session_title'
    messages: Array<{ role: 'system' | 'user'; content: string }>
    temperature: number
    maxTokens: number
  }) => Promise<unknown>
  /** Write the title on the chat session. */
  store: (sessionId: string, title: string) => Promise<void>
}

/**
 * Name a chat after what it holds (wish 7cab338c): after the first exchange
 * the model writes a short title — it only writes the text; nothing here
 * decides anything from it. A member's own rename (assistant.conversation_rename,
 * `user_title`) always wins over this name in the lists.
 */
export async function writeSessionTitle(
  input: SessionTitleInput,
  deps: SessionTitleDeps,
): Promise<void> {
  const response = await deps.complete({
    userId: input.userId,
    task: 'assistant.session_title',
    temperature: 0.2,
    maxTokens: 40,
    messages: [
      {
        role: 'system',
        content:
          'You name a conversation between a person and their company assistant. Write one short title (at most 8 words) that says what the conversation is about, in the language the person wrote in. Reply with the title only: no quotes, no punctuation at the end, no explanation.',
      },
      {
        role: 'user',
        content: `Person:\n${input.message.slice(0, 2000)}\n\nAssistant:\n${input.reply.slice(0, 2000)}`,
      },
    ],
  })
  const raw = extractChatContent(response).trim()
  // Strip wrapping quotes the model may add (structure, not meaning).
  const title = raw
    .replace(/^["'“”„«»]+|["'“”„«»]+$/g, '')
    .trim()
    .slice(0, TITLE_MAX)
  if (!title)
    throw new Error(`session title for ${input.sessionId}: the model wrote an empty title`)
  await deps.store(input.sessionId, title)
}

/** The gateway call behind a session title (llmChatCompletion, cost row task assistant.session_title). */
export const sessionTitleCompletion: SessionTitleDeps['complete'] = async (input) => {
  const { llmChatCompletion } = await import('$lib/server/llm/llm-client')
  return llmChatCompletion(input)
}
