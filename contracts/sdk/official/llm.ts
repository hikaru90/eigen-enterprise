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

// ── wave 5 groundwork (messages/calls on the SDK, appended): speech to text ─────────────────────
import type { OfficialModuleContext } from './module'

/**
 * Speech to text through the core's gateway (the company's STT slot; $lib/server/llm/stt-client,
 * audio-upload, stt-audio): reading a voice upload from a request (the raw audio body with its MIME
 * type, or the legacy multipart form; a wrong one is a 400 from the core), the gateway's audio
 * format for a MIME type, the size limits, and the transcription itself (cost-tracked like `chat`).
 * The browser half (recorder, clip speech check, microphone, dictation) is the UI kit's voice part.
 * The host injects `ctx.speech`; `speechOf(ctx)` reads it and fails loud without one.
 */
export type SpeechAudioUpload = { bytes: Uint8Array; mimeType: string; language?: string }

export type SpeechAudio = {
  bytes: Uint8Array
  /** The gateway's format (`formatFromMime`). */
  format: string
  /** ISO-639-1, only when a person chose it — never a default. */
  language?: string
  /** Spelling/vocabulary context; never forces a language. */
  prompt?: string
}

export type ModuleSpeech = {
  /** The voice upload of a request, at most `maxBytes`; a missing, empty, too large or unsupported one is a 400. */
  readAudioUpload(request: Request, maxBytes: number): Promise<SpeechAudioUpload>
  /** The gateway's audio format for a MIME type, null when unsupported. */
  formatFromMime(mime: string): string | null
  /** The core's limits: any upload, one voice message's length and size. */
  limits: { maxAudioBytes: number; clipMaxSeconds: number; clipMaxAudioBytes: number }
  /** The transcript ('' = no speech). `task` is a task of the core's AI usage registry. */
  transcribe(input: { userId: string; audio: SpeechAudio; task: string; contentOrigin?: 'memory' }): Promise<string>
}

/** What the host adds to a module's context for this service. */
export type WithSpeech = { speech: ModuleSpeech }

/** The speech service of this module's context; throws when the host injected none. */
export function speechOf(ctx: OfficialModuleContext): ModuleSpeech {
  const speech = (ctx as OfficialModuleContext & Partial<WithSpeech>).speech
  if (!speech) throw new Error(`module ${ctx.moduleId}: its context has no speech service (the core's module host injects ctx.speech)`)
  return speech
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

// ── messages on the SDK (appended): embeddings ─────────────────────────────────────────────────
/**
 * Text embeddings through the core's gateway (the company's embedding model; cost-tracked for
 * `userId` under `task`, a task of the core's AI usage registry). One vector per input, in order.
 * The host injects `ctx.embeddings`; `embeddingsOf(ctx)` reads it and fails loud without one.
 */
export type ModuleEmbeddings = {
  embed(userId: string, inputs: string[], task: string): Promise<number[][]>
}

/** What the host adds to a module's context for this service. */
export type WithEmbeddings = { embeddings: ModuleEmbeddings }

/** The embedding service of this module's context; throws when the host injected none. */
export function embeddingsOf(ctx: OfficialModuleContext): ModuleEmbeddings {
  const embeddings = (ctx as OfficialModuleContext & Partial<WithEmbeddings>).embeddings
  if (!embeddings) throw new Error(`module ${ctx.moduleId}: its context has no embedding service (the core's module host injects ctx.embeddings)`)
  return embeddings
}
