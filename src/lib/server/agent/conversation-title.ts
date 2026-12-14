import type { AiTaskId } from '$lib/ai-usage/tasks'
import type { ChatMessage } from '$lib/server/llm/llm-client'
import { assertOutputScript, outputLanguageInstruction } from '$lib/server/llm/output-language'
import { extractChatContent } from '$lib/server/ontology/llm-json'
import type { DurableConversationIndex, DurableConversationRow } from './conversation-index'
import type { GatewayCompleteFn } from './gateway-model'

/**
 * A chat's name, written by the model (wish 7cab338c, decision 2 of round 3): once after the
 * first exchange and again after each compaction (from the summary the conversation then
 * continues from). The name is new text, so the LLM writes it — through the gateway, as the
 * conversation's person, under its own task `assistant.title` (cost attached; only the person's
 * assistant chats are named, so the task is always the assistant's). No heuristic decides
 * whether the topic moved on: the two moments are structural. A name the person gave by hand
 * (`user_title`) is never overwritten: no model call is made for it, and the store refuses the
 * write while it is set.
 */

/** Longest name kept (the same bound as a member's own name, renameRunBody). */
export const CONVERSATION_TITLE_MAX = 120
const TITLE_MAX_TOKENS = 64

export type ConversationTitleSource =
  /** The first exchange: the person's words and the agent's reply. */
  | { kind: 'exchange'; person: string; reply: string }
  /** A compaction summary: what the conversation holds now. */
  | { kind: 'summary'; summary: string }

export type ConversationTitleDeps = {
  complete: GatewayCompleteFn
  /** The language that person reads in. */
  language: (userId: string) => Promise<string>
}

const SYSTEM =
  'You name a conversation between a person and an AI assistant. Reply with the name only: a short title of at most six words that says what the conversation is about. No quotes, no punctuation at the end, no explanation.'

/** Longest slice of each part the namer reads (the name needs the gist, not the whole text). */
const SOURCE_MAX_CHARS = 4000

function clip(text: string): string {
  return text.length > SOURCE_MAX_CHARS ? `${text.slice(0, SOURCE_MAX_CHARS)}… (cut)` : text
}

function sourceText(source: ConversationTitleSource): string {
  if (source.kind === 'exchange') {
    return `<conversation>\n[Person]: ${clip(source.person)}\n\n[Assistant]: ${clip(source.reply)}\n</conversation>`
  }
  return `<conversation-summary>\n${clip(source.summary)}\n</conversation-summary>`
}

/** Writes the name, or throws (empty answer; OutputScriptError on a foreign script). */
export async function writeConversationTitle(
  deps: ConversationTitleDeps,
  input: { llmUserId: string; task: AiTaskId; source: ConversationTitleSource },
): Promise<string> {
  const language = await deps.language(input.llmUserId)
  const source = sourceText(input.source)
  const messages: ChatMessage[] = [
    { role: 'system', content: `${SYSTEM}\n${outputLanguageInstruction(language)}` },
    { role: 'user', content: `${source}\n\nName this conversation.` },
  ]
  const response = await deps.complete({
    userId: input.llmUserId,
    messages,
    temperature: 0,
    maxTokens: TITLE_MAX_TOKENS,
    task: input.task,
  })
  // Parsing only: the first line, without wrapping quotes, cut to the stored bound.
  const firstLine = extractChatContent(response).trim().split('\n')[0] ?? ''
  const title = firstLine
    .trim()
    .replace(/^["'“”„«»]+|["'“”„«»]+$/g, '')
    .trim()
    .slice(0, CONVERSATION_TITLE_MAX)
    .trim()
  if (!title) throw new Error('the conversation name came back empty')
  return assertOutputScript(title, { language, what: 'conversation name', source })
}

/**
 * Name one indexed conversation. `kept_own_name`: the person named it themselves (no model call);
 * `named`: the model's name is stored. The call is billed to `assistant.title`; the caller runs it
 * under the trace of the reply that triggered it (durable-harness).
 */
export async function nameConversation(
  deps: ConversationTitleDeps & { index: Pick<DurableConversationIndex, 'setAiTitle'> },
  row: DurableConversationRow,
  source: ConversationTitleSource,
): Promise<'named' | 'kept_own_name'> {
  if (row.userTitle !== null) return 'kept_own_name'
  const title = await writeConversationTitle(deps, { llmUserId: row.llmUserId, task: 'assistant.title', source })
  // The store guards the race with a rename that landed meanwhile (user_title IS NULL).
  return (await deps.index.setAiTitle(row.id, title)) ? 'named' : 'kept_own_name'
}
