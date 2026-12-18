import { AsyncLocalStorage } from 'node:async_hooks'
import { aiTaskOperation, aiTaskReasoning, type AiTaskId } from '$lib/ai-usage/tasks'
import { activityProviderForLlmConfig } from '$lib/server/activity/gateway-providers'
import { logActivityCall } from '$lib/server/activity/log-call'
import { addTraceTokens } from '$lib/server/activity/trace-context'
import { getDb } from '$lib/server/db'
import { env } from '$lib/server/env/private-env'
import { isTransientLlmFailure, LlmCutShortError, LlmHttpError, LlmNotConfiguredError } from '$lib/server/llm/errors'
import {
  gatewayReportedCostUsdForLog,
  reportedCallTokens,
  reportedTokenCount,
  type TokenUsage,
} from '$lib/server/llm/gateway-cost'
import { fitEmbeddingResponse } from '$lib/server/llm/matryoshka'
import { assertGatewayCallWithinMemberDailyCap } from '$lib/server/llm/member-daily-cap'
import {
  assertPoolModel,
  chatOutputBudget,
  chatReasoning,
  modelSupportsTemperature,
  modelTakesPdfAsPageImages,
  ttsSendsVoice,
} from '$lib/server/llm/model-pool'
import { opperAudioUrl, opperSpeechAudio, opperTranscriptionBody, opperUsageTagHeaders } from '$lib/server/llm/opper'
import { companySlotSource, resolveSlot, slotRoute, type SlotTarget } from '$lib/server/llm/slots'
import { isGraphScaleQuiet } from '$lib/server/observability/graph-scale-quiet'
import { EMBEDDING_UPSTREAM_INPUTS_PER_REQUEST, embedOneByOne } from './embedding-split'
import { sanitizeChatMessages } from '$lib/server/observability/strip-embeddings'

/**
 * Tool calls carried on an assistant message (OpenAI chat-completions shape),
 * passed through to the gateway verbatim (durable agent engine).
 */
export type AssistantToolCalls = Array<{
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}>

/**
 * A file the model reads together with a user message's text (e.g. an uploaded
 * brand guide). Sent as an OpenAI chat-completions content part: `image_url`
 * (data URL) for images, `file` (`file_data` data URL) for PDFs — or one image per
 * page for a pool model that reads no PDF files (pdfAsPageImages). A provider or
 * model without that input answers with an HTTP error, surfaced as
 * LlmHttpError — never a silent text-only call. The bytes go to the provider
 * only: logs and analytics record the type, name and size.
 */
export type ChatAttachment =
  | { type: 'image'; mime: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string }
  | { type: 'pdf'; filename: string; base64: string }

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Assistant message tool calls (OpenAI shape, verbatim passthrough). */
  tool_calls?: AssistantToolCalls
  /** role:'tool' messages: the id of the call this message answers. */
  tool_call_id?: string
  /** Files sent with this message's text; user messages only. */
  attachments?: ChatAttachment[]
}

function attachmentContentPart(attachment: ChatAttachment): Record<string, unknown> {
  switch (attachment.type) {
    case 'image':
      return {
        type: 'image_url',
        image_url: { url: `data:${attachment.mime};base64,${attachment.base64}` },
      }
    case 'pdf':
      return {
        type: 'file',
        file: {
          filename: attachment.filename,
          file_data: `data:application/pdf;base64,${attachment.base64}`,
        },
      }
  }
}

/** The request-body message: a message with attachments becomes text + file content parts. */
function toWireMessage(message: ChatMessage): Record<string, unknown> {
  const { attachments, ...rest } = message
  if (!attachments || attachments.length === 0) return rest
  return {
    ...rest,
    content: [{ type: 'text', text: message.content }, ...attachments.map(attachmentContentPart)],
  }
}

/** PDFs as page images, for a model that reads images only (model-pool.ts pdfAsPageImages). */
async function withPdfsAsPageImages(messages: ChatMessage[]): Promise<ChatMessage[]> {
  if (!messages.some((m) => m.attachments?.some((a) => a.type === 'pdf'))) return messages
  const { pdfPageImages } = await import('../../../../contracts/sdk/official/office/pdf/page-images')
  return Promise.all(
    messages.map(async (m) => {
      if (!m.attachments) return m
      const attachments = await Promise.all(
        m.attachments.map(async (a): Promise<ChatAttachment[]> =>
          a.type === 'pdf'
            ? (await pdfPageImages(Buffer.from(a.base64, 'base64'))).map((jpeg) => ({ type: 'image', mime: 'image/jpeg', base64: jpeg.toString('base64') }))
            : [a],
        ),
      )
      return { ...m, attachments: attachments.flat() }
    }),
  )
}

function assertAttachmentsOnUserMessages(messages: ChatMessage[]): void {
  for (const message of messages) {
    if (message.attachments && message.attachments.length > 0 && message.role !== 'user') {
      throw new Error(
        `attachments are only sent on a user message; got them on a ${message.role} message`,
      )
    }
  }
}

/** Providers with no embeddings endpoint — memory features need a different provider. */
const NO_EMBEDDING_PROVIDERS = new Set(['github_copilot'])

export {
  extractGatewayReportedCostUsd,
  gatewayReportedCostUsdForLog,
  requireGatewayReportedCostUsd,
} from '$lib/server/llm/gateway-cost'

/** model = the id sent; poolModel = the pool id it routes (its traits: temperature, Matryoshka), when it is one. */
type RoutingConfig = { model: string; poolModel?: string; provider?: Record<string, unknown> }

export type { LlmContentOrigin, LlmProviderKind, ResolvedLlmConfig } from '$lib/server/llm/types'
import type { LlmContentOrigin, LlmProviderKind, ResolvedLlmConfig } from '$lib/server/llm/types'

const EMBEDDING_DIMENSIONS = 1536
const AI_ID_ALLOWED = /^[A-Za-z0-9\-_.~@()!':|]+$/

function normalizeAiIdentifier(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim()
  if (!trimmed) return fallback
  if (AI_ID_ALLOWED.test(trimmed)) return trimmed
  const normalized = trimmed.replace(/[^A-Za-z0-9\-_.~@()!':|]/g, '-').replace(/-+/g, '-')
  return normalized || fallback
}



/** Hostname from gateway base URL for activity logs (handles missing `https://`). */
export function gatewayHostFromBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/$/, '')
  try {
    return new URL(trimmed).hostname.toLowerCase()
  } catch {
    try {
      return new URL(`https://${trimmed}`).hostname.toLowerCase()
    } catch {
      return trimmed.slice(0, 120)
    }
  }
}

/**
 * Per-user rate-limit state. Keyed by userId so that concurrent captures from different users
 * do not queue behind each other — only a single user's own successive LLM calls are spaced out.
 * Using a shared global queue previously caused one user's capture to block every other user's
 * LLM access for the duration of their pipeline.
 */
type UserLlmState = {
  lastRequestAt: number
  lastEndedAt: number
  queue: Promise<void>
  /** Separate queue for STT requests — avoids contention with ingest/enrichment. */
  sttQueue: Promise<void>
  lastSttRequestAt: number
  serialQueue: Promise<void>
}
const userLlmState = new Map<string, UserLlmState>()

/** Nested LLM calls (e.g. agent tool follow-ups) must not re-enter the user gate. */
const llmNestDepth = new AsyncLocalStorage<number>()

function getUserLlmState(userId: string): UserLlmState {
  let state = userLlmState.get(userId)
  if (!state) {
    state = {
      lastRequestAt: 0,
      lastEndedAt: 0,
      queue: Promise.resolve(),
      sttQueue: Promise.resolve(),
      lastSttRequestAt: 0,
      serialQueue: Promise.resolve(),
    }
    userLlmState.set(userId, state)
  }
  return state
}

function serialLlmRequestsEnabled(): boolean {
  const raw = env.LLM_SERIAL_REQUESTS?.trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes'
}

/**
 * Serial mode: one in-flight request per user; next starts only after the prior finishes
 * and `LLM_MIN_REQUEST_INTERVAL_MS` has elapsed since it ended.
 */
async function runLlmRequestGated<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const depth = llmNestDepth.getStore() ?? 0
  if (depth > 0) {
    return llmNestDepth.run(depth + 1, fn)
  }

  const intervalMs = minRequestIntervalMs()
  const state = getUserLlmState(userId)

  // Chain synchronously (assign before await) so concurrent callers cannot pass the gate together.
  const slot = state.serialQueue.then(async () => {
    const elapsed = Date.now() - state.lastEndedAt
    const waitMs = Math.max(0, intervalMs - elapsed)
    if (waitMs > 0) {
      await sleep(waitMs)
    }
    try {
      return await llmNestDepth.run(1, fn)
    } finally {
      state.lastEndedAt = Date.now()
    }
  })
  state.serialQueue = slot.then(
    () => undefined,
    () => undefined,
  )
  return slot
}

function extractUsage(body: unknown): TokenUsage | undefined {
  if (!body || typeof body !== 'object') return undefined
  return (body as { usage?: TokenUsage }).usage
}

/**
 * finish_reason "length" with fewer completion tokens than the max_tokens we sent:
 * the provider stopped on its own limit, so the reply is incomplete. A reply that
 * used our whole budget is the caller's budget and is returned as is.
 */
function cutShortBelowBudget(
  body: unknown,
  usage: TokenUsage | undefined,
  maxTokens: number,
): LlmCutShortError | null {
  const finish = (body as { choices?: Array<{ finish_reason?: unknown }> } | null)?.choices?.[0]
    ?.finish_reason
  const completion = usage?.completion_tokens
  if (finish !== 'length' || typeof completion !== 'number' || completion >= maxTokens) return null
  return new LlmCutShortError(completion, maxTokens)
}

function minRequestIntervalMs(): number {
  const raw = env.LLM_MIN_REQUEST_INTERVAL_MS?.trim()
  if (!raw) return 1000
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error('LLM_MIN_REQUEST_INTERVAL_MS must be a non-negative number')
  }
  return parsed
}

function requestTimeoutMs(): number {
  const raw = env.LLM_REQUEST_TIMEOUT_MS?.trim()
  if (!raw) return 60_000 // 60 s default
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('LLM_REQUEST_TIMEOUT_MS must be a positive number')
  }
  return parsed
}

/**
 * Speech to text has its own budget (wish 671fb8e9): a call's 30 s microphone
 * chunk on the speech-to-text model of the time (via OpenRouter) took up to ~45 s in the
 * activity log, and one attempt ran past the 60 s chat budget
 * (LLM_REQUEST_TIMEOUT_MS) only to succeed in 41 s on the next — the
 * provider queues, it does not hang. 150 s covers a 60 s chunk (MAX_CHUNK_MS)
 * with that queueing; LLM_STT_TIMEOUT_MS overrides it.
 */
const STT_TIMEOUT_MS = 150_000

function sttTimeoutMs(): number {
  const raw = env.LLM_STT_TIMEOUT_MS?.trim()
  if (!raw) return STT_TIMEOUT_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('LLM_STT_TIMEOUT_MS must be a positive number')
  }
  return parsed
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extractChatResponseText(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const choices = (body as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) return ''
  const message = (choices[0] as { message?: { content?: unknown } }).message
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && 'text' in part) {
          const text = (part as { text?: unknown }).text
          return typeof text === 'string' ? text : ''
        }
        return ''
      })
      .filter(Boolean)
      .join('')
  }
  return ''
}

/** Memory text never reaches the logs: its calls log sizes, not words (LlmContentOrigin). */
function keepsText(origin: LlmContentOrigin | undefined): boolean {
  return origin !== 'memory'
}

function logLlmChatRequest(
  logCtx: string,
  attempt: number,
  messages: ChatMessage[],
  origin: LlmContentOrigin | undefined,
): void {
  if (isGraphScaleQuiet()) return
  console.log(`[llm.chat:${logCtx}] request attempt ${attempt}/${3}`)
  for (const message of messages) {
    console.log(
      keepsText(origin)
        ? `[llm.chat:${logCtx}] ${message.role}:\n${message.content}`
        : `[llm.chat:${logCtx}] ${message.role}: (${origin}, ${message.content.length} chars not logged)`,
    )
  }
}

function logLlmChatResponse(
  logCtx: string,
  attempt: number,
  body: unknown,
  origin: LlmContentOrigin | undefined,
): void {
  if (isGraphScaleQuiet()) return
  const text = extractChatResponseText(body)
  console.log(
    keepsText(origin)
      ? `[llm.chat:${logCtx}] response attempt ${attempt}:\n${text}`
      : `[llm.chat:${logCtx}] response attempt ${attempt}: (${origin}, ${text.length} chars not logged)`,
  )
}

const EMBEDDING_LOG_INPUT_MAX = 100

function truncateForEmbeddingLog(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= EMBEDDING_LOG_INPUT_MAX) return trimmed
  return `${trimmed.slice(0, EMBEDDING_LOG_INPUT_MAX - 3)}...`
}

function logLlmEmbeddingRequest(
  attempt: number,
  input: string | string[],
  origin: LlmContentOrigin | undefined,
  logCtx = 'embedding',
): void {
  if (isGraphScaleQuiet()) {
    console.info(`[graph-scale] llm ${logCtx} attempt ${attempt}/${3}`)
    return
  }
  console.log(`[llm.embedding] request attempt ${attempt}/${3}`)
  if (!keepsText(origin)) {
    const count = Array.isArray(input) ? input.length : 1
    console.log(`[llm.embedding] input: ${count} text(s) (${origin}, not logged)`)
    return
  }
  if (Array.isArray(input)) {
    for (const [index, text] of input.entries()) {
      console.log(`[llm.embedding] input[${index}]: ${truncateForEmbeddingLog(text)}`)
    }
  } else {
    console.log(`[llm.embedding] input: ${truncateForEmbeddingLog(input)}`)
  }
}

function logLlmSttRequest(
  attempt: number,
  model: string,
  audio: { bytes: Uint8Array; format: string; language?: string },
): void {
  if (isGraphScaleQuiet()) return
  console.log(
    `[llm.stt] request attempt ${attempt}/${3} model=${model} format=${audio.format} bytes=${audio.bytes.byteLength}${audio.language ? ` language=${audio.language}` : ''}`,
  )
}

function logLlmSttResponse(
  attempt: number,
  body: unknown,
  origin: LlmContentOrigin | undefined,
): void {
  if (isGraphScaleQuiet()) return
  if (!keepsText(origin)) {
    console.log(`[llm.stt] response attempt ${attempt}: (${origin} transcript not logged)`)
    return
  }
  if (!body || typeof body !== 'object') {
    console.log(`[llm.stt] response attempt ${attempt}: (empty response)`)
    return
  }
  if ('text' in body && typeof (body as { text?: unknown }).text === 'string') {
    console.log(`[llm.stt] response attempt ${attempt}:\n${(body as { text: string }).text}`)
    return
  }
  const choices = (body as { choices?: unknown }).choices
  if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
    const content = (choices[0] as { message?: { content?: unknown } }).message?.content
    if (typeof content === 'string') {
      console.log(`[llm.stt] response attempt ${attempt}:\n${content}`)
      return
    }
  }
  console.log(`[llm.stt] response attempt ${attempt}: (no transcript text in response)`)
}

async function waitForLlmRateLimit(userId: string): Promise<void> {
  if (serialLlmRequestsEnabled()) return

  const intervalMs = minRequestIntervalMs()
  if (intervalMs === 0) return

  const state = getUserLlmState(userId)

  // Each call appends a slot to this user's queue. The slot:
  //   1. Waits for the previous slot to finish (i.e. previous request started).
  //   2. Computes how long to wait based on when the last request started.
  //   3. Sleeps only for that gap.
  //   4. Records the new start time and resolves — releasing the queue for the next caller.
  //
  // Crucially the slot resolves *before* the HTTP request completes, so a nested
  // llmChatCompletion call (e.g. from answer_question inside the agent loop) never
  // deadlocks waiting on the outer call's in-flight HTTP request.
  const slot = state.queue.then(async () => {
    const now = Date.now()
    const elapsed = now - state.lastRequestAt
    const waitMs = Math.max(0, intervalMs - elapsed)
    if (waitMs > 0) {
      await sleep(waitMs)
    }
    state.lastRequestAt = Date.now()
    // Slot resolves here — next queued call for this user can now run its spacing check.
  })
  state.queue = slot
  await slot
}

/**
 * Rate limiter for STT requests — separate queue so speech-to-text does not contend
 * with ingest/enrichment LLM calls. Uses the same per-user interval but independent
 * queue chain.
 */
async function waitForSttRateLimit(userId: string): Promise<void> {
  if (serialLlmRequestsEnabled()) return

  const intervalMs = minRequestIntervalMs()
  if (intervalMs === 0) return

  const state = getUserLlmState(userId)

  const slot = state.sttQueue.then(async () => {
    const now = Date.now()
    const elapsed = now - state.lastSttRequestAt
    const waitMs = Math.max(0, intervalMs - elapsed)
    if (waitMs > 0) {
      await sleep(waitMs)
    }
    state.lastSttRequestAt = Date.now()
  })
  state.sttQueue = slot
  await slot
}


/**
 * THE check on a per-call chat model (plan/phase-ai-coworkers.md §5): an override names a chat
 * model of the vetted pool (model-pool.ts), whoever passes it (a co-worker's own model, the
 * brand extraction model). Anything else, a blank string included, fails loud
 * (ModelNotInPoolError) before any request: a slot never holds a model we haven't vetted, and
 * neither does a single call.
 */
function chatModelOverride(requested: string): string {
  return assertPoolModel('chat', requested.trim())
}

/**
 * The model a chat call sends. On eigenInference and the endpoint: the company's chat slot (a
 * pool model), unless the caller is a dedicated tool identity with an explicit model. An
 * onboarding provider outside the pool's namespace (Copilot, a models.dev provider) routes by
 * its own saved model name.
 */
async function chatRoutingConfig(target: SlotTarget, requestedOverride?: string): Promise<RoutingConfig> {
  const modelOverride = requestedOverride === undefined ? undefined : chatModelOverride(requestedOverride)
  if (target.model) {
    // A pool model goes out under the id its provider routes it by (Opper's EU id, OpenRouter's id).
    if (modelOverride) return { model: slotRoute(target, modelOverride), poolModel: modelOverride }
    return { model: slotWireModel(target), poolModel: target.model }
  }
  const config = target.config
  const model = modelOverride || config.modelChat?.trim() || env.LLM_MODEL_CHAT?.trim()
  if (!model) {
    throw new LlmNotConfiguredError(
      `No chat model configured for this ${config.provider} credential — set one under Settings → LLM.`,
    )
  }
  return { model }
}

/** The install's fixed embedding model; an onboarding provider outside the pool routes by its own saved model. */
async function embeddingRoutingConfig(target: SlotTarget): Promise<RoutingConfig> {
  if (target.model) return { model: slotWireModel(target), poolModel: target.model }
  const config = target.config
  if (NO_EMBEDDING_PROVIDERS.has(config.provider) && !config.modelEmbedding?.trim()) {
    throw new LlmNotConfiguredError(
      `${config.provider} does not provide embeddings — save an endpoint and key under Settings → AI provider → Advanced for memory features.`,
    )
  }
  const model = config.modelEmbedding?.trim() || env.LLM_MODEL_EMBEDDING?.trim()
  if (!model) {
    throw new LlmNotConfiguredError(
      `No embedding model configured for this ${config.provider} credential — set one under Settings → LLM.`,
    )
  }
  return { model }
}

/** What a chat completion for this identity resolves to right now — the truthful "which model am I". */
export type ChatModelDescription = {
  provider: LlmProviderKind
  /** The upstream model name the gateway sends. */
  model: string
  billing: 'byok' | 'platform'
  gatewayHost: string
}

/**
 * The provider + model a chat completion for `userId` resolves to, by the
 * exact resolution llmChatCompletion uses (the company's chat slot, routing).
 * Never returns credentials.
 */
export async function describeChatModel(userId: string): Promise<ChatModelDescription> {
  const target = await resolveSlot('chat', userId)
  const config = target.config
  const byok = target.source === 'byok'
  const routing = await chatRoutingConfig(target)
  return {
    provider: config.provider,
    model: routing.model,
    billing: byok ? 'byok' : 'platform',
    gatewayHost: gatewayHostFromBaseUrl(config.baseUrl),
  }
}

/**
 * The embedding model an embedding for `userId` resolves to right now (the id the gateway
 * sends), by the exact resolution llmCreateEmbeddings uses. In-process vector caches key on it
 * (kernel.tool_search), so a vector never meets one made by another model.
 */
export async function describeEmbeddingModel(userId: string): Promise<string> {
  return (await embeddingRoutingConfig(await resolveSlot('embedding', userId))).model
}

/**
 * Default completion budget when callers omit maxTokens.
 * Gateways that treat missing max_tokens as the full model context window
 * (e.g. 262144) reject small prompts: prompt + context > context.
 * Keep this well below typical context windows and large enough for JSON judges.
 */
export const DEFAULT_CHAT_MAX_TOKENS = 8192

/** The AI usage log's preview of a chat: its first user message, never Memory text. */
function chatActivityPreview(
  messages: ChatMessage[],
  origin: LlmContentOrigin | undefined,
): string | undefined {
  if (!keepsText(origin)) return undefined
  return messages.find((m) => m.role === 'user')?.content || ''
}

/** The AI usage log's preview of an embedding: its first input, never Memory text. */
function embeddingActivityPreview(
  input: string | string[],
  origin: LlmContentOrigin | undefined,
): string | undefined {
  if (!keepsText(origin)) return undefined
  return Array.isArray(input) ? input[0] : input
}

/**
 * Chat completions: `POST ${baseUrl}/chat/completions`, by model name.
 */
export async function llmChatCompletion(input: {
  userId: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  /** What the call is for: the cost row's task, and the name in the server logs. */
  task: AiTaskId
  /** A finer name for the cost row's `operation` than the task's own (an agent loop's step). */
  operationLabel?: string
  /**
   * Explicit chat model for this call (a co-worker's own model) — wins
   * over per-credential/env chat routing, never silently defaulted. Must be a chat model of the
   * vetted pool (model-pool.ts), else ModelNotInPoolError before any request.
   */
  modelOverride?: string
  /** OpenAI-compatible JSON object mode — gateway must support response_format. */
  responseFormat?: 'json_object'
  /** A conversation's id: on OpenRouter it pins the session to one provider endpoint (warm prompt cache). */
  aiSessionId?: string
  /** `'memory'` when the messages carry a person's Memory: its text is never logged or analysed. */
  contentOrigin?: LlmContentOrigin
  /**
   * OpenAI chat-completions `tools` definitions — passed through to the
   * gateway request body verbatim. Requires an OpenAI-shaped provider;
   * API-shape providers (Anthropic messages, Codex responses) fail loud
   * instead of silently dropping the tools.
   */
  tools?: unknown[]
  /** OpenAI `tool_choice`, passed through verbatim when tools are sent. */
  toolChoice?: unknown
  /**
   * OpenRouter plugins (e.g. `[{ id: 'web' }]`, web-search.ts), passed through verbatim. Only an
   * OpenRouter-served call may send them: on any other provider the call fails loud before a request.
   */
  plugins?: unknown[]
}): Promise<unknown> {
  // The company's daily AI cap per member (DC3): refused before any provider call or retry.
  await assertGatewayCallWithinMemberDailyCap(input.userId)
  return serialLlmRequestsEnabled()
    ? runLlmRequestGated(input.userId, () => llmChatCompletionInner(input))
    : llmChatCompletionInner(input)
}

async function llmChatCompletionInner(input: {
  userId: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  task: AiTaskId
  operationLabel?: string
  modelOverride?: string
  responseFormat?: 'json_object'
  aiSessionId?: string
  contentOrigin?: LlmContentOrigin
  tools?: unknown[]
  toolChoice?: unknown
  plugins?: unknown[]
}): Promise<unknown> {
  assertAttachmentsOnUserMessages(input.messages)
  const target = await resolveSlot('chat', input.userId)
  if (input.plugins !== undefined && target.pool !== 'openrouter') {
    throw new LlmNotConfiguredError(
      `OpenRouter plugins were asked for, but the company's chat runs on ${target.pool ?? target.config.provider}, which has none.`,
    )
  }
  const config = target.config
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const url = `${config.baseUrl}/chat/completions`
  const routing = await chatRoutingConfig(target, input.modelOverride)
  const { task } = input
  const operation = input.operationLabel ?? aiTaskOperation(task)
  // sanitizeChatMessages spreads each message, so tool calls and attachments pass through it.
  const messages = sanitizeChatMessages(input.messages) as ChatMessage[]
  const wireMessages = (
    modelTakesPdfAsPageImages(routing.poolModel ?? routing.model) ? await withPdfsAsPageImages(messages) : messages
  ).map(toWireMessage)
  const origin = input.contentOrigin
  const aiSessionId = normalizeAiIdentifier(input.aiSessionId, `user-${input.userId}`)
  // OpenRouter pins a session's calls to one provider endpoint, so its prompt cache stays warm
  // across an agent's steps and turns. Only a caller's own session, never the per-user fallback.
  const providerSessionId =
    input.aiSessionId?.trim() && target.pool === 'openrouter' ? aiSessionId.slice(0, 256) : null
  // Opper does the same with `prompt_cache_key` (body; also forwarded to Mistral, which serves
  // DeepSeek there and bills cached tokens at ~2 % of input) and `X-Session-Affinity` (header):
  // without them a conversation's calls spread over upstream replicas that never saw its prefix
  // (docs.opper.ai/build/gateway/prompt-caching; owner 2026-12-10: only 7–18 % was cached).
  const opperCacheKey = input.aiSessionId?.trim() && target.pool === 'opper' ? aiSessionId.slice(0, 256) : null

  // The task's reasoning level goes to a pool model that thinks (model-pool chatReasoning), and
  // its thinking allowance — sized by the level it runs at — goes on top of max_tokens (wish e7ac122f).
  const reasoning = chatReasoning(routing.poolModel ?? null, target.pool, aiTaskReasoning(task))
  const maxTokens = chatOutputBudget(
    routing.poolModel ?? routing.model,
    input.maxTokens ?? DEFAULT_CHAT_MAX_TOKENS,
    reasoning.applied,
  )
  const maxAttempts = 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStart = Date.now()
    const db = getDb()
    try {
      if (!isGraphScaleQuiet()) {
        console.info(`[llm.chat:${task}] attempt ${attempt}/${maxAttempts}`, {
          model: routing.model,
          messageCount: messages.length,
          totalChars: messages.reduce((n, m) => n + m.content.length, 0),
        })
      } else {
        console.info(`[graph-scale] llm ${task} attempt ${attempt}/${maxAttempts}`)
      }
      logLlmChatRequest(task, attempt, messages, origin)
      await waitForLlmRateLimit(input.userId)
      const fetchStart = Date.now()
      const timeoutMs = requestTimeoutMs()
      const ac = new AbortController()
      const timeoutHandle = setTimeout(
        () => ac.abort(new Error(`LLM request timed out after ${timeoutMs}ms`)),
        timeoutMs,
      )
      let res: Response
      try {
        res = await fetch(url, {
          signal: ac.signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
            ...opperUsageTagHeaders(config),
            ...(opperCacheKey ? { 'X-Session-Affinity': opperCacheKey } : {}),
          },
          body: JSON.stringify({
            model: routing.model,
            messages: wireMessages,
            ...(input.temperature !== undefined && modelSupportsTemperature(routing.poolModel ?? routing.model)
              ? { temperature: input.temperature }
              : {}),
            max_tokens: maxTokens,
            ...reasoning.body,
            ...(input.responseFormat === 'json_object'
              ? { response_format: { type: 'json_object' } }
              : {}),
            ...(input.tools !== undefined ? { tools: input.tools } : {}),
            ...(input.toolChoice !== undefined ? { tool_choice: input.toolChoice } : {}),
            ...(providerSessionId ? { session_id: providerSessionId } : {}),
            ...(opperCacheKey ? { prompt_cache_key: opperCacheKey } : {}),
            ...(input.plugins !== undefined ? { plugins: input.plugins } : {}),
          }),
        })
      } finally {
        clearTimeout(timeoutHandle)
      }

      const text = await res.text()
      let json: unknown
      try {
        json = JSON.parse(text) as unknown
      } catch {
        json = { raw: text }
      }

      if (!res.ok) {
        console.error(`[llm.chat:${task}] DIAG 4xx`, {
          status: res.status,
          model: routing.model,
          messageCount: messages.length,
          messageSizes: messages.map((m) => ({ role: m.role, len: m.content.length })),
          totalChars: messages.reduce((n, m) => n + m.content.length, 0),
          responseBody: keepsText(origin) ? text : `(${origin}, ${text.length} chars not logged)`,
        })
        const message =
          typeof json === 'object' && json && 'error' in json
            ? JSON.stringify((json as { error?: unknown }).error)
            : text.slice(0, 500)
        throw new LlmHttpError(res.status, message)
      }

      const attemptMs = Date.now() - attemptStart
      const fetchMs = Date.now() - fetchStart
      const usage = extractUsage(json)
      const baseCost = gatewayReportedCostUsdForLog(json, res.headers)
      if (!isGraphScaleQuiet()) {
        console.info(`[llm.chat:${task}] gateway response ok`, {
          attempt,
          httpStatus: res.status,
          attemptMs,
          fetchMs,
          prompt_tokens: usage?.prompt_tokens,
          completion_tokens: usage?.completion_tokens,
          reasoning_tokens: usage?.completion_tokens_details?.reasoning_tokens,
          reasoning: reasoning.applied,
          total_tokens: usage?.total_tokens,
          cached_tokens: usage?.prompt_tokens_details?.cached_tokens,
          cache_write_tokens: usage?.prompt_tokens_details?.cache_write_tokens,
        })
      }
      logLlmChatResponse(task, attempt, json, origin)
      // The trace (e.g. one assistant reply) counts the tokens its calls reported.
      addTraceTokens(reportedTokenCount(usage))
      const cutShort = cutShortBelowBudget(json, usage, maxTokens)
      // A cut-short call was still billed: its row keeps the cost, under its own name.
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task,
        model: routing.model,
        operation: `llm.chat.${operation}.${cutShort ? 'cut_short' : 'success'}(attempt=${attempt})`,
        attempt,
        outcome: cutShort ? 'cut_short' : 'ok',
        baseCostUsd: baseCost,
        context: chatActivityPreview(input.messages, origin),
        durationMs: attemptMs,
        tokens: reportedCallTokens(usage),
      })
      if (cutShort) throw cutShort
      return json
    } catch (err) {
      lastError = err
      const msg = err instanceof Error ? err.message : String(err)
      console.warn(`[llm.chat:${task}] attempt ${attempt} failed`, {
        afterMs: Date.now() - attemptStart,
        message: msg.slice(0, 500),
      })
      // A cut-short reply already has its (billed) activity row.
      if (!(err instanceof LlmCutShortError)) {
        await logActivityCall(db, input.userId, {
          provider: activityProvider,
          gatewayHost,
          task,
          model: routing.model,
          operation: `llm.chat.${operation}.error(attempt=${attempt})`,
          baseCostUsd: 0,
          context: chatActivityPreview(input.messages, origin),
          errorMessage: msg,
          durationMs: Date.now() - attemptStart,
        })
      }
      if (attempt === maxAttempts) break
      // Owner, 2026-12-10: no blind repeats — a failure that fails the same way every time
      // (a 4xx other than 408/409/425/429) is not sent again; it is logged above with its reason.
      if (!isTransientLlmFailure(err)) {
        console.warn(`[llm.chat:${task}] not retried: the failure is not transient`, { message: msg.slice(0, 200) })
        break
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`LLM request failed after ${maxAttempts} attempts`)
}

/**
 * One streamed chat completion's input: what llmChatCompletion takes (no tools or plugins — a
 * stream is text being written), plus where the text goes as it arrives.
 */
export type LlmChatStreamInput = {
  userId: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  task: AiTaskId
  operationLabel?: string
  modelOverride?: string
  responseFormat?: 'json_object'
  aiSessionId?: string
  contentOrigin?: LlmContentOrigin
  /** Each piece of text as the provider sends it, with the characters received so far. */
  onDelta: (delta: string, chars: number) => void
  /** Stops the stream (the person pressed Stop or closed the page); the call ends with an AbortError. */
  signal?: AbortSignal
}

/** An AbortError, the way fetch reports a cancelled request. */
function streamAborted(): Error {
  const err = new Error('The model stream was stopped')
  err.name = 'AbortError'
  return err
}

/**
 * Streamed chat completion (OpenAI-compatible `stream: true`, usage in the last chunk): the
 * text arrives through `onDelta` while the model writes it, and the call resolves with the
 * same body shape llmChatCompletion returns (`choices[0].message.content`, `usage`), so the
 * caller reads it the same way. The gateway's rules all hold: the member's daily cap, the
 * company's chat slot (BYOK / platform), the rate limit, one activity_call_log row per attempt
 * with the provider-reported cost. An attempt that failed before any text arrived is retried
 * (3 attempts); once text has reached the caller a failure is final (no doubled text).
 */
export async function llmChatCompletionStream(input: LlmChatStreamInput): Promise<unknown> {
  await assertGatewayCallWithinMemberDailyCap(input.userId)
  return serialLlmRequestsEnabled()
    ? runLlmRequestGated(input.userId, () => llmChatCompletionStreamInner(input))
    : llmChatCompletionStreamInner(input)
}

/** One SSE `data:` payload of a chat-completions stream, as far as the gateway reads it. */
type StreamChunk = {
  choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>
  usage?: TokenUsage & { cost?: unknown }
  cost?: unknown
  error?: unknown
}

/** Splits an SSE byte stream into its `data:` payloads (comment and event lines skipped). */
export async function* sseDataPayloads(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        if (line.startsWith('data:')) yield line.slice(5).trim()
      }
      if (done) {
        const last = buffer.trim()
        if (last.startsWith('data:')) yield last.slice(5).trim()
        return
      }
    }
  } finally {
    reader.releaseLock()
  }
}

async function llmChatCompletionStreamInner(input: LlmChatStreamInput): Promise<unknown> {
  const target = await resolveSlot('chat', input.userId)
  const config = target.config
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const url = `${config.baseUrl}/chat/completions`
  const routing = await chatRoutingConfig(target, input.modelOverride)
  const { task } = input
  const operation = input.operationLabel ?? aiTaskOperation(task)
  const messages = sanitizeChatMessages(input.messages) as ChatMessage[]
  const wireMessages = messages.map(toWireMessage)
  const origin = input.contentOrigin
  const aiSessionId = normalizeAiIdentifier(input.aiSessionId, `user-${input.userId}`)
  const providerSessionId =
    input.aiSessionId?.trim() && target.pool === 'openrouter' ? aiSessionId.slice(0, 256) : null
  // The task's reasoning level and the thinking allowance it leaves, as in llmChatCompletion.
  const reasoning = chatReasoning(routing.poolModel ?? null, target.pool, aiTaskReasoning(task))
  const maxTokens = chatOutputBudget(
    routing.poolModel ?? routing.model,
    input.maxTokens ?? DEFAULT_CHAT_MAX_TOKENS,
    reasoning.applied,
  )
  const maxAttempts = 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (input.signal?.aborted) throw streamAborted()
    const attemptStart = Date.now()
    const db = getDb()
    let text = ''
    let finish: unknown = null
    let usage: (TokenUsage & { cost?: unknown }) | undefined
    let rootCost: unknown
    let headers: Headers | null
    // The idle budget: LLM_REQUEST_TIMEOUT_MS without a byte, not for the whole (long) stream.
    const idleMs = requestTimeoutMs()
    const ac = new AbortController()
    let idle: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(() => ac.abort(new Error(`LLM stream idle for ${idleMs}ms`)), idleMs)
    }
    const onAbort = () => ac.abort(streamAborted())
    input.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      logLlmChatRequest(task, attempt, messages, origin)
      await waitForLlmRateLimit(input.userId)
      arm()
      const res = await fetch(url, {
        signal: ac.signal,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${config.apiKey}`,
          ...opperUsageTagHeaders(config),
        },
        body: JSON.stringify({
          model: routing.model,
          messages: wireMessages,
          stream: true,
          stream_options: { include_usage: true },
          ...(input.temperature !== undefined && modelSupportsTemperature(routing.poolModel ?? routing.model)
            ? { temperature: input.temperature }
            : {}),
          max_tokens: maxTokens,
          ...reasoning.body,
          ...(input.responseFormat === 'json_object' ? { response_format: { type: 'json_object' } } : {}),
          ...(providerSessionId ? { session_id: providerSessionId } : {}),
        }),
      })
      headers = res.headers
      if (!res.ok || !res.body) {
        const body = await res.text()
        throw new LlmHttpError(res.status, keepsText(origin) ? body.slice(0, 500) : `(${body.length} chars)`)
      }
      for await (const payload of sseDataPayloads(res.body)) {
        arm()
        if (payload === '[DONE]') break
        let chunk: StreamChunk
        try {
          chunk = JSON.parse(payload) as StreamChunk
        } catch {
          throw new LlmHttpError(502, `the provider sent an unreadable stream chunk (${payload.length} chars)`)
        }
        if (chunk.error) throw new LlmHttpError(502, JSON.stringify(chunk.error).slice(0, 500))
        const choice = chunk.choices?.[0]
        const delta = choice?.delta?.content
        if (typeof delta === 'string' && delta) {
          text += delta
          input.onDelta(delta, text.length)
        }
        if (choice?.finish_reason) finish = choice.finish_reason
        if (chunk.usage) usage = chunk.usage
        if (chunk.cost !== undefined) rootCost = chunk.cost
      }
      const json = {
        choices: [{ message: { role: 'assistant', content: text }, finish_reason: finish }],
        ...(usage ? { usage } : {}),
        ...(rootCost !== undefined ? { cost: rootCost } : {}),
      }
      const attemptMs = Date.now() - attemptStart
      logLlmChatResponse(task, attempt, json, origin)
      addTraceTokens(reportedTokenCount(usage))
      const cutShort = cutShortBelowBudget(json, usage, maxTokens)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task,
        model: routing.model,
        operation: `llm.chat.${operation}.stream.${cutShort ? 'cut_short' : 'success'}(attempt=${attempt})`,
        attempt,
        outcome: cutShort ? 'cut_short' : 'ok',
        baseCostUsd: gatewayReportedCostUsdForLog(json, headers),
        context: chatActivityPreview(input.messages, origin),
        durationMs: attemptMs,
        tokens: reportedCallTokens(usage),
      })
      if (cutShort) throw cutShort
      return json
    } catch (err) {
      const stopped = input.signal?.aborted === true
      const failure = stopped ? streamAborted() : ac.signal.aborted && ac.signal.reason instanceof Error ? ac.signal.reason : err
      lastError = failure
      const msg = failure instanceof Error ? failure.message : String(failure)
      if (!(failure instanceof LlmCutShortError)) {
        await logActivityCall(db, input.userId, {
          provider: activityProvider,
          gatewayHost,
          task,
          model: routing.model,
          operation: `llm.chat.${operation}.stream.${stopped ? 'stopped' : 'error'}(attempt=${attempt})`,
          // What a stopped or broken stream cost is reported only in its last chunk; none came.
          baseCostUsd: 0,
          context: chatActivityPreview(input.messages, origin),
          errorMessage: msg,
          durationMs: Date.now() - attemptStart,
        })
      }
      // Stopped, cut short, or text already shown: final.
      if (stopped || failure instanceof LlmCutShortError || text.length > 0) throw failure
      console.warn(`[llm.chat.stream:${task}] attempt ${attempt} failed`, { message: msg.slice(0, 500) })
      if (attempt === maxAttempts) break
    } finally {
      if (idle) clearTimeout(idle)
      input.signal?.removeEventListener('abort', onAbort)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`LLM stream failed after ${maxAttempts} attempts`)
}

/** The text of a chat completion body (llmChatCompletion / llmChatCompletionStream). */
export function chatCompletionText(body: unknown): string {
  return extractChatResponseText(body)
}

/**
 * Embeddings: `POST ${baseUrl}/embeddings`, by model name.
 */
export async function llmCreateEmbeddings(input: {
  userId: string
  input: string | string[]
  /** What the vectors are for. */
  task: AiTaskId
  /** `'memory'` when the texts are a person's Memory: they are never logged. */
  contentOrigin?: LlmContentOrigin
}): Promise<unknown> {
  // The embedding model takes one input per request (embedding-split.ts): a batch goes as single-text requests.
  if (Array.isArray(input.input) && input.input.length > EMBEDDING_UPSTREAM_INPUTS_PER_REQUEST) {
    return embedOneByOne(input.input, (text) => llmCreateEmbeddings({ ...input, input: [text] }))
  }
  await assertGatewayCallWithinMemberDailyCap(input.userId)
  return serialLlmRequestsEnabled()
    ? runLlmRequestGated(input.userId, () => llmCreateEmbeddingsInner(input))
    : llmCreateEmbeddingsInner(input)
}

async function llmCreateEmbeddingsInner(input: {
  userId: string
  input: string | string[]
  task: AiTaskId
  contentOrigin?: LlmContentOrigin
}): Promise<unknown> {
  const target = await resolveSlot('embedding', input.userId)
  const config = target.config
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const url = `${config.baseUrl}/embeddings`
  const routing = await embeddingRoutingConfig(target)

  const maxAttempts = 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStart = Date.now()
    const db = getDb()
    try {
      logLlmEmbeddingRequest(attempt, input.input, input.contentOrigin)
      await waitForLlmRateLimit(input.userId)
      const embAc = new AbortController()
      const embTimeoutMs = requestTimeoutMs()
      const embTimeoutHandle = setTimeout(
        () => embAc.abort(new Error(`LLM embedding request timed out after ${embTimeoutMs}ms`)),
        embTimeoutMs,
      )
      let res: Response
      try {
        if (NO_EMBEDDING_PROVIDERS.has(config.provider)) {
          // Fail loud BEFORE the request: this provider cannot embed at all.
          throw new LlmNotConfiguredError(
            `${config.provider} does not provide embeddings — save an endpoint and key under Settings → AI provider → Advanced for memory features.`,
          )
        }
        res = await fetch(url, {
          signal: embAc.signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
            ...opperUsageTagHeaders(config),
          },
          body: JSON.stringify({
            model: routing.model,
            dimensions: EMBEDDING_DIMENSIONS,
            input: input.input,
          }),
        })
      } finally {
        clearTimeout(embTimeoutHandle)
      }

      const text = await res.text()
      let json: unknown
      try {
        json = JSON.parse(text) as unknown
      } catch {
        json = { raw: text }
      }

      if (!res.ok) {
        const message =
          typeof json === 'object' && json && 'error' in json
            ? JSON.stringify((json as { error?: unknown }).error)
            : text.slice(0, 500)
        throw new LlmHttpError(res.status, message)
      }

      const baseCost = gatewayReportedCostUsdForLog(json, res.headers)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: routing.model,
        operation: `llm.embedding.success(attempt=${attempt})`,
        attempt,
        outcome: 'ok',
        baseCostUsd: baseCost,
        context: embeddingActivityPreview(input.input, input.contentOrigin),
        durationMs: Date.now() - attemptStart,
      })

      // A gateway may ignore `dimensions` for a Matryoshka model (Qwen3: 4096 natively).
      return fitEmbeddingResponse(routing.poolModel ?? routing.model, json, EMBEDDING_DIMENSIONS)
    } catch (err) {
      lastError = err
      const message = err instanceof Error ? err.message : String(err)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: routing.model,
        operation: `llm.embedding.error(attempt=${attempt})`,
        attempt,
        outcome: 'error',
        baseCostUsd: 0,
        context: embeddingActivityPreview(input.input, input.contentOrigin),
        errorMessage: message,
        durationMs: Date.now() - attemptStart,
      })
      if (attempt === maxAttempts) break
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`LLM embedding request failed after ${maxAttempts} attempts`)
}

export type LlmTranscriptionAudio = {
  bytes: Uint8Array
  format: string
  language?: string
  /**
   * Vocabulary/spelling context. OpenRouter's STT body has no `prompt`; it reaches OpenAI's
   * transcription `prompt` through the provider passthrough (`provider.options.openai`), and
   * other providers never see it.
   */
  prompt?: string
}

function sttTranscriptPreview(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  if ('text' in body && typeof (body as { text?: unknown }).text === 'string') {
    return (body as { text: string }).text.slice(0, 200)
  }
  const choices = (body as { choices?: unknown }).choices
  if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
    const content = (choices[0] as { message?: { content?: unknown } }).message?.content
    if (typeof content === 'string') return content.slice(0, 200)
  }
  return ''
}

/**
 * Where speech-to-text's credentials come from: the company's source (Settings → AI). Audio
 * goes where every other slot goes: eigenInference, or the company's own endpoint.
 */
export async function sttCredentialSource(userId: string): Promise<'byok' | 'platform'> {
  return (await companySlotSource(userId)) === 'byok' ? 'byok' : 'platform'
}

/** The endpoint + key a transcription uses; throws LlmNotConfiguredError when it is missing. */
export async function loadOpenRouterSttConfig(userId: string): Promise<ResolvedLlmConfig> {
  return (await resolveSlot('stt', userId)).config
}

/** The id a pool slot's request sends: its provider's route for the slot's pool model. */
function slotWireModel(target: SlotTarget): string {
  if (!target.model || !target.route) {
    throw new LlmNotConfiguredError(`The ${target.slot} slot resolved without a model.`)
  }
  return target.route
}

/** Speech on Opper has its own endpoints and JSON shapes (opper.ts); OpenRouter's are the default contract. */
type SpeechShape = 'openrouter' | 'opper'

function speechShape(target: SlotTarget): SpeechShape {
  return target.pool === 'opper' ? 'opper' : 'openrouter'
}

/**
 * Speech-to-text on the company's speech-to-text slot: OpenRouter `POST /audio/transcriptions`
 * (JSON `input_audio`), or on Opper `POST <origin>/v3/audio/transcriptions` (JSON data-URL
 * `audio`; opper.ts). Both answer `{ text, usage.cost }`.
 */
export async function llmCreateTranscription(input: {
  userId: string
  audio: LlmTranscriptionAudio
  task: AiTaskId
  /** `'memory'` for a voice note to Memory: its transcript is never logged. */
  contentOrigin?: LlmContentOrigin
}): Promise<unknown> {
  await assertGatewayCallWithinMemberDailyCap(input.userId)
  const target = await resolveSlot('stt', input.userId)
  const run = () =>
    llmCreateTranscriptionDedicated({ ...input, model: slotWireModel(target) }, target.config, speechShape(target))
  return serialLlmRequestsEnabled() ? runLlmRequestGated(input.userId, run) : run()
}

async function llmCreateTranscriptionDedicated(
  input: {
    userId: string
    model: string
    audio: LlmTranscriptionAudio
    task: AiTaskId
    contentOrigin?: LlmContentOrigin
  },
  config: ResolvedLlmConfig,
  shape: SpeechShape,
): Promise<unknown> {
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const url = shape === 'opper' ? opperAudioUrl(config.baseUrl, 'transcriptions') : `${config.baseUrl}/audio/transcriptions`
  // Opper's body has no prompt (vocabulary): like every non-OpenAI model on OpenRouter, it never gets one.
  const body = JSON.stringify(
    shape === 'opper'
      ? opperTranscriptionBody(input.model, input.audio)
      : {
          model: input.model,
          input_audio: {
            data: Buffer.from(input.audio.bytes).toString('base64'),
            format: input.audio.format,
          },
          ...(input.audio.language ? { language: input.audio.language } : {}),
          ...(input.audio.prompt ? { provider: { options: { openai: { prompt: input.audio.prompt } } } } : {}),
          temperature: 0,
        },
  )

  const maxAttempts = 3
  const timeoutMs = sttTimeoutMs()
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStart = Date.now()
    const db = getDb()
    let timedOut = false
    try {
      logLlmSttRequest(attempt, input.model, input.audio)
      await waitForSttRateLimit(input.userId)
      const ac = new AbortController()
      const timeoutHandle = setTimeout(() => {
        timedOut = true
        ac.abort(new Error(`LLM STT request timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      let res: Response
      try {
        res = await fetch(url, {
          signal: ac.signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body,
        })
      } finally {
        clearTimeout(timeoutHandle)
      }

      const text = await res.text()
      let json: unknown
      try {
        json = JSON.parse(text) as unknown
      } catch {
        json = { raw: text }
      }

      if (!res.ok) {
        const message =
          typeof json === 'object' && json && 'error' in json
            ? JSON.stringify((json as { error?: unknown }).error)
            : text.slice(0, 500)
        throw new Error(`LLM STT HTTP ${res.status}: ${message}`)
      }

      const sttCost = gatewayReportedCostUsdForLog(json, res.headers)
      logLlmSttResponse(attempt, json, input.contentOrigin)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: input.model,
        operation: `llm.stt.success(attempt=${attempt},model=${input.model})`,
        attempt,
        outcome: 'ok',
        baseCostUsd: sttCost,
        context:
          (keepsText(input.contentOrigin) ? sttTranscriptPreview(json) : '') ||
          `stt:${input.model}${sttCost === 0 ? ' (usage cost missing from gateway)' : ''}`,
        durationMs: Date.now() - attemptStart,
      })

      return json
    } catch (err) {
      lastError = err
      const message = err instanceof Error ? err.message : String(err)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: input.model,
        operation: `llm.stt.error(attempt=${attempt},model=${input.model})`,
        attempt,
        outcome: 'error',
        baseCostUsd: 0,
        context: `format=${input.audio.format}`,
        errorMessage: message,
        durationMs: Date.now() - attemptStart,
      })
      // A timeout means the provider is queued: the same request again only multiplies the wait.
      // The caller keeps the audio and sends it again (a call's chunk stays retryable in the browser).
      if (timedOut || attempt === maxAttempts) break
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`LLM STT request failed after ${maxAttempts} attempts`)
}

/**
 * Text-to-speech via OpenRouter `POST /audio/speech` (OpenAI-compatible; raw mp3 back), or on
 * Opper `POST <origin>/v3/audio/speech` (JSON back, base64 mp3 + usage.cost; opper.ts).
 * A model that speaks in its own voice (Voxtral, pool `ttsVoice`) is sent no voice.
 * Returns the gateway's audio bytes (mp3) — the assistant's voice is the
 * gateway's neural TTS, never the browser's speechSynthesis.
 * Runs on the company's text-to-speech slot (eigenInference or the company's
 * own endpoint), like speech to text.
 */
export async function llmCreateSpeech(input: {
  userId: string
  voice: string
  text: string
  task: AiTaskId
}): Promise<Uint8Array> {
  await assertGatewayCallWithinMemberDailyCap(input.userId)
  const target = await resolveSlot('tts', input.userId)
  const model = slotWireModel(target)
  const voice = ttsSendsVoice(target.model!) ? input.voice : null
  const run = () => llmCreateSpeechDedicated({ ...input, model, voice }, target.config, speechShape(target))
  return serialLlmRequestsEnabled() ? runLlmRequestGated(input.userId, run) : run()
}

async function llmCreateSpeechDedicated(
  input: { userId: string; model: string; voice: string | null; text: string; task: AiTaskId },
  config: ResolvedLlmConfig,
  shape: SpeechShape,
): Promise<Uint8Array> {
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const url = shape === 'opper' ? opperAudioUrl(config.baseUrl, 'speech') : `${config.baseUrl}/audio/speech`
  const voice = input.voice === null ? {} : { voice: input.voice }
  const body = JSON.stringify(
    shape === 'opper'
      ? { model: input.model, input: input.text, ...voice }
      : { model: input.model, input: input.text, ...voice, response_format: 'mp3' },
  )

  const maxAttempts = 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStart = Date.now()
    const db = getDb()
    try {
      await waitForSttRateLimit(input.userId)
      const timeoutMs = requestTimeoutMs()
      const ac = new AbortController()
      const timeoutHandle = setTimeout(
        () => ac.abort(new Error(`LLM TTS request timed out after ${timeoutMs}ms`)),
        timeoutMs,
      )
      let res: Response
      try {
        res = await fetch(url, {
          signal: ac.signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body,
        })
      } finally {
        clearTimeout(timeoutHandle)
      }

      if (!res.ok) {
        const text = await res.text()
        let message = text.slice(0, 500)
        try {
          const json = JSON.parse(text) as unknown
          if (typeof json === 'object' && json && 'error' in json) {
            message = JSON.stringify((json as { error?: unknown }).error)
          }
        } catch {
          // not JSON — the sliced text is the message
        }
        throw new Error(`LLM TTS HTTP ${res.status}: ${message}`)
      }

      if (shape === 'opper') {
        const answer = (await res.json()) as unknown
        const bytes = opperSpeechAudio(answer)
        const cost = gatewayReportedCostUsdForLog(answer, res.headers)
        await logActivityCall(db, input.userId, {
          provider: activityProvider,
          gatewayHost,
          task: input.task,
          model: input.model,
          operation: `llm.tts.success(attempt=${attempt},model=${input.model})`,
          attempt,
          outcome: 'ok',
          baseCostUsd: cost,
          context: `tts:${input.model}${cost === 0 ? ' (usage cost missing from gateway)' : ''}`,
          durationMs: Date.now() - attemptStart,
        })
        return bytes
      }

      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('application/json')) {
        // A JSON body here is a gateway shape mismatch, not audio — fail loud.
        const text = await res.text()
        throw new Error(`LLM TTS returned JSON instead of audio bytes: ${text.slice(0, 200)}`)
      }

      const bytes = new Uint8Array(await res.arrayBuffer())
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: input.model,
        operation: `llm.tts.success(attempt=${attempt},model=${input.model})`,
        attempt,
        outcome: 'ok',
        baseCostUsd: 0,
        context: `tts:${input.model} (usage cost not reported for /audio/speech)`,
        durationMs: Date.now() - attemptStart,
      })
      return bytes
    } catch (err) {
      lastError = err
      const message = err instanceof Error ? err.message : String(err)
      await logActivityCall(db, input.userId, {
        provider: activityProvider,
        gatewayHost,
        task: input.task,
        model: input.model,
        operation: `llm.tts.error(attempt=${attempt},model=${input.model})`,
        attempt,
        outcome: 'error',
        baseCostUsd: 0,
        context: `tts:${input.model}`,
        errorMessage: message,
        durationMs: Date.now() - attemptStart,
      })
      if (attempt === maxAttempts) break
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`LLM TTS request failed after ${maxAttempts} attempts`)
}
