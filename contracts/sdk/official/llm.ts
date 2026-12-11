/**
 * Model calls of an official module (plan/phase-module-repos.md, "llm"): always through the core's
 * gateway (AGENTS.md: never a direct provider call), so cost tracking stays attached. `task` must be
 * a task of the core's AI usage registry (src/lib/ai-usage/tasks.ts), else the call throws.
 */
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type ChatInput = {
  /** The person the call is billed to. */
  userId: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  task: string
  /** 'memory': the content is the person's workspace — never logged. */
  contentOrigin?: 'memory'
}

export type ModuleLlm = {
  /** The gateway's chat completion (an OpenAI-shaped response: `choices[0].message.content`). */
  chat(input: ChatInput): Promise<unknown>
  /** Runs `fn` on the company's own AI provider; throws when the company has none set up. */
  onCompanyProvider<T>(fn: () => Promise<T>): Promise<T>
  /** Refuses (throws) a text with letters of a script `language` is not written in and `source` does not contain. */
  assertOutputScript(text: string, opts: { language: string; what: string; source?: string }): string
}

/**
 * Appended (contacts on the SDK): a chat input that asks for a JSON object reply (the gateway's
 * `responseFormat`; the host passes the input through unchanged). `ctx.llm.chat` accepts it.
 */
export type JsonChatInput = ChatInput & { responseFormat?: 'json_object' }

/** Walks an error's cause chain (bounded) for an error of this name (the host's classes are not shared with a module bundle). */
function namedInChain(err: unknown, name: string): Error | null {
  let current: unknown = err
  for (let guard = 0; current && guard < 8; guard += 1) {
    if (current instanceof Error && current.name === name) return current
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause
      continue
    }
    break
  }
  return null
}

/** The company has no AI provider set up (the gateway's LlmNotConfiguredError, anywhere in the cause chain). */
export function isLlmNotConfigured(err: unknown): boolean {
  return namedInChain(err, 'LlmNotConfiguredError') !== null
}

/** The provider answered with an HTTP failure (the gateway's LlmHttpError itself): its status, else null. */
export function llmHttpStatus(err: unknown): number | null {
  if (!(err instanceof Error) || err.name !== 'LlmHttpError') return null
  const status = (err as Error & { status?: unknown }).status
  return typeof status === 'number' ? status : null
}

// ── appended (brand on the SDK): files with a message, and a session pin ───────────────────────

/** A file sent with a user message's text (the gateway's ChatAttachment): an image or a PDF, base64. */
export type ChatAttachment =
  | { type: 'image'; mime: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string }
  | { type: 'pdf'; filename: string; base64: string }

/** A message that may carry files (user messages only, as the gateway reads them). */
export type ChatMessageWithAttachments = ChatMessage & { attachments?: ChatAttachment[] }

/**
 * A JSON-mode chat input whose messages may carry files, optionally pinned to one provider session
 * (`aiSessionId`, warm prompt cache on OpenRouter). `ctx.llm.chat` accepts it: the host passes the
 * whole input through to the gateway (official-sdk.ts proves the gateway takes these fields).
 */
export type AttachmentChatInput = Omit<JsonChatInput, 'messages'> & {
  messages: ChatMessageWithAttachments[]
  aiSessionId?: string
}

/** Appended (brand on the SDK): the provider did not answer in time (the gateway's LlmTimeoutError, anywhere in the cause chain). */
export function isLlmTimeout(err: unknown): boolean {
  return namedInChain(err, 'LlmTimeoutError') !== null
}
