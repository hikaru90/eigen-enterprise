import { createHash } from 'node:crypto'
import type { AiTaskId } from '$lib/ai-usage/tasks'
import { runInTrace, type CapturedTrace } from '$lib/server/activity/trace-context'
import { CONTENT_BLOCKED, isLlmContentBlockedError } from '$lib/server/llm/errors'
import type { ChatMessage } from '$lib/server/llm/llm-client'
import { chatModels, modelMaxTools } from '$lib/server/llm/model-pool'
import { summarizeToolInput, toolStepTarget } from '$lib/tool-steps/summary'
import {
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  getCurrentSystemPrompt,
  getCurrentTools,
  type AssistantMessage,
  type Model,
  type Models,
  type PiMessage,
  type PiTool,
  type ProviderStreams,
  type StopReason,
  type TextContent,
  type ThinkingContent,
  type ToolCall,
  type TranscriptContext,
  type PiUsage,
} from './pi-durable'
import { finalStepAnswer, type FinalStep } from './final-step'

/**
 * The pi-ai provider whose model calls ARE LLM-gateway calls
 * (plan/phase-durable.md D4): there is no direct provider HTTP anywhere —
 * BYOK resolution, rate limits, gateway retries, activity_call_log and PostHog
 * cost tracking all stay in the gateway. Non-streaming: one complete
 * AssistantMessage per call (the gateway has no streaming variant today).
 */

/** The provider id recorded in every durable conversation's pi.agent doc. */
export const GATEWAY_PROVIDER_ID = 'ee-gateway'
/**
 * The company's chat slot (routed by the gateway, not here): what the brain runs on. Every chat
 * model of the vetted pool is exposed too, under its pool id, for agents with their own model
 * (AI co-workers); a call on one of those carries it to the gateway as `modelOverride`.
 */
export const GATEWAY_MODEL_ID = 'orchestrator'
const GATEWAY_API_ID = 'ee-gateway'

/** The gateway completion seam — production wires llmChatCompletion here. */
export type GatewayCompleteFn = (input: {
  userId: string
  messages: ChatMessage[]
  tools?: unknown[]
  temperature?: number
  maxTokens?: number
  /** The durable conversation's provider session id — PostHog session grouping. */
  aiSessionId?: string
  /** What the conversation's calls are for (declared by whoever dispatched it). */
  task: AiTaskId
  /**
   * A pool chat model for this call (the conversation's own model); absent = the company's
   * chat slot. The gateway refuses a model outside the pool (llm-client chatModelOverride).
   */
  modelOverride?: string
  /** `none` on a question's last step (question-budget.ts): the tools stay declared, none may be called. */
  toolChoice?: 'none'
}) => Promise<unknown>

export type GatewayModelDeps = {
  complete: GatewayCompleteFn
  /**
   * provider-session-id → gateway billing identity, task and the trace the call is counted under
   * (the conversation's live turn — plan/reply-cost-complete.md). A missing mapping throws loud:
   * the durable agent must never make an anonymous or unnamed model call. The trace is carried
   * explicitly because this stream runs in pi-durable's shared scheduler, whose ambient async
   * context may belong to another conversation's reply.
   */
  resolveCall: (
    providerSessionId: string,
  ) => Promise<{ userId: string; task: AiTaskId; trace: CapturedTrace; finalStep?: FinalStep }>
}

const GATEWAY_TEMPERATURE = 0
const VALID_WIRE_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/
const MAX_WIRE_TOOL_NAME_LEN = 64

/** Everyday namespaces prioritized when a model caps the number of tool declarations per request. */
const PRIORITY_TOOL_NAMESPACES = [
  'messages.',
  'drive.',
  'tasks.',
  'memory.',
  'coworkers.',
  'org.',
  'contacts.',
  'email.',
  'calendar.',
] as const

const TOOLS_CAPPED_SYSTEM_NOTE =
  'Additional company tools beyond the direct tool list are available through `ee`.'

/** Reversible per-request mapping between kernel tool names (e.g. `messages.post`) and OpenAI wire names (`^[a-zA-Z0-9_-]{1,64}$`). */
export type ToolNameCodec = {
  toWire(original: string): string
  fromWire(wire: string): string
}

/**
 * Build a bijective tool-name codec for the given kernel tool names.
 * Already-valid names (`ee`, `a__b`) keep their exact name; dotted or invalid
 * names map to `^[a-zA-Z0-9_-]{1,64}$` with hash disambiguation on collision or truncation.
 */
export function buildToolNameCodec(names: Iterable<string>): ToolNameCodec {
  const unique = [...new Set(names)]
  const toWireMap = new Map<string, string>()
  const fromWireMap = new Map<string, string>()

  const encodeDisallowed = (name: string): string => {
    const sanitized = name.replace(/\./g, '__').replace(/[^a-zA-Z0-9_-]/g, '_')
    const base = sanitized.length > 0 ? sanitized : 'tool'
    if (base.length <= MAX_WIRE_TOOL_NAME_LEN && !fromWireMap.has(base)) {
      return base
    }
    const hash = createHash('sha256').update(name).digest('hex').slice(0, 8)
    for (let attempt = 1; ; attempt++) {
      const suffix = attempt === 1 ? hash : `${hash}_${attempt}`
      const prefixLen = Math.max(0, MAX_WIRE_TOOL_NAME_LEN - 1 - suffix.length)
      const candidate =
        prefixLen > 0 ? `${base.slice(0, prefixLen)}_${suffix}` : suffix.slice(0, MAX_WIRE_TOOL_NAME_LEN)
      if (!fromWireMap.has(candidate)) return candidate
    }
  }

  // Pass 1: preserve already-valid wire names so encoded dotted names cannot collide with them.
  for (const name of unique) {
    if (VALID_WIRE_TOOL_NAME.test(name)) {
      toWireMap.set(name, name)
      fromWireMap.set(name, name)
    }
  }

  // Pass 2: encode remaining names uniquely within 64 chars.
  for (const name of unique) {
    if (toWireMap.has(name)) continue
    const wire = encodeDisallowed(name)
    toWireMap.set(name, wire)
    fromWireMap.set(wire, name)
  }

  return {
    toWire(original: string): string {
      const existing = toWireMap.get(original)
      if (existing !== undefined) return existing
      const wire =
        VALID_WIRE_TOOL_NAME.test(original) && !fromWireMap.has(original)
          ? original
          : encodeDisallowed(original)
      toWireMap.set(original, wire)
      fromWireMap.set(wire, original)
      return wire
    },
    fromWire(wire: string): string {
      return fromWireMap.get(wire) ?? wire
    },
  }
}

function collectContextToolNames(context: TranscriptContext): string[] {
  const names = getCurrentTools(context.messages).map((t) => t.name)
  for (const message of context.messages as readonly PiMessage[]) {
    if (message.role !== 'assistant') continue
    for (const block of message.content) {
      if (block.type === 'toolCall') names.push(block.name)
    }
  }
  return names
}

function toolPriorityRank(name: string): number {
  if (name === 'ee') return 0
  const nsIdx = PRIORITY_TOOL_NAMESPACES.findIndex((prefix) => name.startsWith(prefix))
  if (nsIdx >= 0) return nsIdx + 1
  return PRIORITY_TOOL_NAMESPACES.length + 1
}

function capToolsForModel(
  tools: readonly PiTool[],
  maxTools: number | null,
): { tools: PiTool[]; truncated: boolean } {
  if (maxTools === null || tools.length <= maxTools) {
    return { tools: [...tools], truncated: false }
  }
  if (maxTools <= 0) {
    return { tools: [], truncated: tools.length > 0 }
  }
  const prioritized = [...tools].sort((a, b) => toolPriorityRank(a.name) - toolPriorityRank(b.name))
  return { tools: prioritized.slice(0, maxTools), truncated: true }
}

/** OpenAI chat-completions `tools` entry for one pi-ai tool declaration. */
function toOpenAiTool(tool: PiTool, codec?: ToolNameCodec): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name: codec ? codec.toWire(tool.name) : tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }
}

function textOfContent(content: string | ReadonlyArray<TextContent | { type: 'image'; data: string; mimeType: string }>): string {
  if (typeof content === 'string') return content
  return content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .filter(Boolean)
    .join('')
}

/**
 * Where the current question starts: the last user message. Everything before it is earlier
 * questions, sent as their words only (progressive disclosure, owner 2026-12-14).
 */
function currentQuestionStart(messages: readonly PiMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'user') return i
  return 0
}

/**
 * Within the current question, once the tool results and tool-call arguments not yet collapsed
 * pass this many characters, every step before the latest one is collapsed (see toOpenAiMessages).
 */
export const COLLAPSE_AFTER_CHARS = 40_000
/** A collapsed step's tool-call arguments longer than this (as JSON) are sent as a small stub. */
export const COLLAPSE_ARGUMENTS_OVER_CHARS = 2_000
/** A field of collapsed arguments is kept in the stub when its own JSON is at most this long. */
const COLLAPSED_ARGUMENT_FIELD_MAX_CHARS = 200

function toolResultTextOf(message: Extract<PiMessage, { role: 'toolResult' }>): string {
  return message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('')
}

function toolCallsOf(message: Extract<PiMessage, { role: 'assistant' }>): ToolCall[] {
  return message.content.filter((block): block is ToolCall => block.type === 'toolCall')
}

/** What one current-question message adds to the re-sent size: its tool results or its tool-call arguments. */
function stepChars(message: PiMessage): number {
  if (message.role === 'toolResult') return toolResultTextOf(message).length
  if (message.role === 'assistant') {
    return toolCallsOf(message).reduce((sum, call) => sum + JSON.stringify(call.arguments).length, 0)
  }
  return 0
}

/**
 * Where the current question's collapsed part ends: every message after `questionStart` and before
 * the returned index is collapsed (questionStart itself = nothing collapsed). Walks the question in
 * order with a running size of what is not collapsed yet; when it passes COLLAPSE_AFTER_CHARS,
 * everything before the most recent assistant step collapses and the running size restarts from
 * what remains. A pure function of the history, deciding each message only from the messages up to
 * it: a new step never moves an earlier boundary, so between collapses the prefix sent to the
 * provider is byte-identical from step to step (prompt-cache hits), and nothing re-expands.
 */
export function collapseBoundary(history: readonly PiMessage[], questionStart: number): number {
  let boundary = questionStart
  let latestAssistant = -1
  let running = 0
  for (let index = questionStart + 1; index < history.length; index++) {
    const message = history[index]!
    if (message.role === 'assistant') latestAssistant = index
    running += stepChars(message)
    if (running > COLLAPSE_AFTER_CHARS && latestAssistant > boundary) {
      boundary = latestAssistant
      running = 0
      for (let kept = boundary; kept <= index; kept++) running += stepChars(history[kept]!)
    }
  }
  return boundary
}

/** The JSON arguments of a collapsed tool call: its short fields kept, the rest stated as a size. */
function collapsedArguments(args: ToolCall['arguments'], sentChars: number): string {
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    const json = JSON.stringify(value)
    if (json !== undefined && json.length <= COLLAPSED_ARGUMENT_FIELD_MAX_CHARS) kept[key] = value
  }
  const stub = JSON.stringify({ ...kept, _collapsed: `${sentChars} chars sent` })
  return stub.length <= COLLAPSE_ARGUMENTS_OVER_CHARS ? stub : JSON.stringify({ _collapsed: `${sentChars} chars sent` })
}

/**
 * A collapsed tool result: which tool ran with what (for `ee`, the tool it ran: `tool run drive.read`
 * is drive.read), its size, and that it can be run again. A result shorter than its stub stays.
 */
function collapsedResult(text: string, call: ToolCall | undefined, toolName: string): string {
  const target = call ? toolStepTarget(call.name, call.arguments) : { tool: toolName, input: undefined }
  const input = summarizeToolInput(target.input)
  const label = input ? `${target.tool} (${input})` : target.tool
  const stub = `[earlier result of ${label}: ${text.length} chars, collapsed — run it again if you need it]`
  return stub.length < text.length ? stub : text
}

/**
 * TranscriptContext → OpenAI chat messages: the composed system prompt first and only once
 * (pi-ai carries prompt + tools in system messages; every one is folded into it), then user / assistant
 * (toolCall blocks → `tool_calls`, arguments JSON-stringified) / toolResult
 * (role "tool" + tool_call_id) history.
 *
 * Progressive disclosure (owner 2026-12-14: the brain never starts a question with a 45k-token
 * context): earlier questions go to the model as what was said — the person's words and the
 * brain's answers — never their tool calls and tool results, which were resent on every step
 * until compaction (40–88k prompt tokens per step on cerberus). The durable log keeps them in
 * full; the brain fetches anything it needs again through ee. Structure only: the cut is the
 * last user message.
 *
 * The current question's own steps are sent whole until they grow past COLLAPSE_AFTER_CHARS;
 * then the steps before the latest are collapsed (collapseBoundary, brain cost cut 2026-12-15):
 * a tool result becomes a one-line stub naming the tool and its input, and tool-call arguments
 * over COLLAPSE_ARGUMENTS_OVER_CHARS become a small JSON stub. The latest step is always whole.
 */
export function toOpenAiMessages(context: TranscriptContext, codec?: ToolNameCodec): ChatMessage[] {
  const wireCodec = codec ?? buildToolNameCodec(collectContextToolNames(context))
  const out: ChatMessage[] = []
  const systemPrompt = getCurrentSystemPrompt(context.messages)
  if (systemPrompt.trim()) out.push({ role: 'system', content: systemPrompt })

  const history = context.messages as readonly PiMessage[]
  const questionStart = currentQuestionStart(history)
  const collapsedBefore = collapseBoundary(history, questionStart)
  const callsById = new Map<string, ToolCall>()
  for (const [index, message] of history.entries()) {
    const earlier = index < questionStart
    const collapsed = index > questionStart && index < collapsedBefore
    if (earlier && message.role === 'toolResult') continue
    // System messages are already in the head: getCurrentSystemPrompt replays every one of them
    // (pi-ai collapseSystemMessages). Sending them again here doubled the prompt on every step.
    if (message.role === 'system') continue
    if (message.role === 'user') {
      const text = textOfContent(message.content)
      out.push({ role: 'user', content: text })
      continue
    }
    if (message.role === 'assistant') {
      const text = message.content
        .filter((block): block is TextContent => block.type === 'text')
        .map((block) => block.text)
        .join('')
      // An earlier question's tool calls go with their results: neither is sent.
      const toolCalls = earlier ? [] : toolCallsOf(message)
      if (!text && toolCalls.length === 0) continue
      for (const call of toolCalls) callsById.set(call.id, call)
      out.push({
        role: 'assistant',
        content: text,
        ...(toolCalls.length > 0
          ? {
              tool_calls: toolCalls.map((call) => {
                const json = JSON.stringify(call.arguments)
                const args = collapsed && json.length > COLLAPSE_ARGUMENTS_OVER_CHARS ? collapsedArguments(call.arguments, json.length) : json
                return {
                  id: call.id,
                  type: 'function' as const,
                  function: { name: wireCodec.toWire(call.name), arguments: args },
                }
              }),
            }
          : {}),
      })
      continue
    }
    // toolResult
    const text = toolResultTextOf(message)
    const content = collapsed ? collapsedResult(text, callsById.get(message.toolCallId), message.toolName) : text
    out.push({ role: 'tool', content, tool_call_id: message.toolCallId })
  }
  return out
}

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } as const

/** OpenAI finish_reason → pi-ai stop reason (minimal, mirrors openai-completions). */
function mapStopReason(raw: unknown, hasToolCall: boolean): StopReason {
  if (raw === null || raw === undefined) return hasToolCall ? 'toolUse' : 'stop'
  if (raw === 'stop' || raw === 'end') return 'stop'
  if (raw === 'length') return 'length'
  if (raw === 'tool_calls' || raw === 'function_call') return 'toolUse'
  throw new Error(`gateway returned unsupported finish_reason: ${String(raw)}`)
}

type RawToolCall = {
  id?: unknown
  function?: { name?: unknown; arguments?: unknown }
}

/**
 * Gateway response (raw OpenAI-shaped JSON) → one complete AssistantMessage.
 * Text and/or toolCall blocks; usage mapped from prompt/completion tokens;
 * malformed tool arguments become `argumentsError` with empty arguments.
 */
export function assistantMessageFromGatewayResponse(
  raw: unknown,
  model: Model<string>,
  _providerSessionId: string | undefined,
  codec?: ToolNameCodec,
): AssistantMessage {
  const choice = (raw as { choices?: Array<Record<string, unknown>> })?.choices?.[0]
  if (!choice) throw new Error('gateway response has no choices[0]')
  const message = (choice.message ?? {}) as {
    content?: unknown
    /** The model's reasoning: DeepSeek's field, and other providers' `reasoning`. */
    reasoning_content?: unknown
    reasoning?: unknown
    tool_calls?: RawToolCall[]
  }
  const finishReason = choice.finish_reason

  const content: AssistantMessage['content'] = []
  const reasoning =
    typeof message.reasoning_content === 'string' ? message.reasoning_content : message.reasoning
  // Kept for the person to read (the chat's Reasoning line); never sent back to the provider (toOpenAiMessages).
  if (typeof reasoning === 'string' && reasoning.trim().length > 0) {
    content.push({ type: 'thinking', thinking: reasoning })
  }
  if (typeof message.content === 'string' && message.content.length > 0) {
    content.push({ type: 'text', text: message.content })
  }
  for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
    const rawName = typeof call.function?.name === 'string' ? call.function.name : ''
    const name = codec ? codec.fromWire(rawName) : rawName
    const rawArguments = call.function?.arguments
    let args: ToolCall['arguments'] = {}
    let argumentsError: string | undefined
    if (typeof rawArguments === 'string' && rawArguments.length > 0) {
      try {
        const parsed = JSON.parse(rawArguments) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as ToolCall['arguments']
        } else {
          argumentsError = 'tool arguments were not a JSON object'
        }
      } catch (err) {
        argumentsError = `tool arguments were not valid JSON: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    content.push({
      type: 'toolCall',
      id: typeof call.id === 'string' ? call.id : `call_${content.length}`,
      name,
      arguments: args,
      ...(argumentsError === undefined ? {} : { argumentsError }),
    })
  }

  const usageRaw = (raw as { usage?: Record<string, unknown> })?.usage
  const input = typeof usageRaw?.prompt_tokens === 'number' ? usageRaw.prompt_tokens : 0
  const output = typeof usageRaw?.completion_tokens === 'number' ? usageRaw.completion_tokens : 0
  const usage: PiUsage = {
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens:
      typeof usageRaw?.total_tokens === 'number' ? usageRaw.total_tokens : input + output,
    cost: { ...ZERO_COST },
  }

  let stopReason: StopReason
  try {
    stopReason = mapStopReason(finishReason, content.some((block) => block.type === 'toolCall'))
  } catch (err) {
    return {
      role: 'assistant',
      content,
      api: GATEWAY_API_ID,
      provider: GATEWAY_PROVIDER_ID,
      model: model.id,
      usage,
      stopReason: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
      rawStopReason: typeof finishReason === 'string' ? finishReason : undefined,
      timestamp: Date.now(),
    }
  }

  return {
    role: 'assistant',
    content,
    api: GATEWAY_API_ID,
    provider: GATEWAY_PROVIDER_ID,
    model: model.id,
    ...(typeof choice.id === 'string' ? { responseId: choice.id } : {}),
    usage,
    stopReason,
    rawStopReason: typeof finishReason === 'string' ? finishReason : undefined,
    timestamp: Date.now(),
  }
}

function errorAssistantMessage(model: Model<string>, error: unknown): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: GATEWAY_API_ID,
    provider: GATEWAY_PROVIDER_ID,
    model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...ZERO_COST } },
    stopReason: 'error',
    errorMessage: error instanceof Error ? error.message : String(error),
    // The stored message keeps no error type: the reason goes with it, so the chat can say what to do.
    ...(isLlmContentBlockedError(error) ? { rawStopReason: CONTENT_BLOCKED } : {}),
    timestamp: Date.now(),
  }
}

/**
 * Emit the complete response on the event stream (faux.js shape): start, one
 * end-event per content block (single delta — the gateway is non-streaming),
 * then done. pi-durable commits partials from these events; one delta per
 * block keeps the durable trace honest without fabricating token streams.
 */
function emitMessage(
  events: ReturnType<typeof createAssistantMessageEventStream>,
  message: AssistantMessage,
  reason: Extract<StopReason, 'stop' | 'length' | 'toolUse'>,
): void {
  const partial: AssistantMessage = { ...message, content: [], stopReason: 'pending' }
  events.push({ type: 'start', partial: { ...partial } })
  message.content.forEach((block, contentIndex) => {
    if (block.type === 'thinking') {
      partial.content = [...partial.content, { type: 'thinking', thinking: '' }]
      events.push({ type: 'thinking_start', contentIndex, partial: { ...partial } })
      ;(partial.content[contentIndex] as ThinkingContent).thinking += block.thinking
      events.push({ type: 'thinking_delta', contentIndex, delta: block.thinking, partial: { ...partial } })
      events.push({ type: 'thinking_end', contentIndex, content: block.thinking, partial: { ...partial } })
      return
    }
    if (block.type === 'text') {
      partial.content = [...partial.content, { type: 'text', text: '' }]
      events.push({ type: 'text_start', contentIndex, partial: { ...partial } })
      if (block.text) {
        ;(partial.content[contentIndex] as TextContent).text += block.text
        events.push({ type: 'text_delta', contentIndex, delta: block.text, partial: { ...partial } })
      }
      events.push({ type: 'text_end', contentIndex, content: block.text, partial: { ...partial } })
      return
    }
    if (block.type === 'toolCall') {
      partial.content = [
        ...partial.content,
        { type: 'toolCall', id: block.id, name: block.name, arguments: {} },
      ]
      events.push({ type: 'toolcall_start', contentIndex, partial: { ...partial } })
      const delta = JSON.stringify(block.arguments)
      if (delta !== '{}') {
        events.push({ type: 'toolcall_delta', contentIndex, delta, partial: { ...partial } })
      }
      partial.content[contentIndex] = block
      events.push({ type: 'toolcall_end', contentIndex, toolCall: block, partial: { ...partial } })
    }
  })
  events.push({ type: 'done', reason, message })
  events.end(message)
}

/**
 * The custom provider api: `stream`/`streamSimple` call the LLM gateway.
 * Errors are emitted on the stream (pi-durable's own retry/backoff then
 * applies) — this layer never retries on its own.
 */
export function createGatewayProviderApi(deps: GatewayModelDeps): ProviderStreams {
  const stream = (
    model: Model<string>,
    context: TranscriptContext,
    options?: { sessionId?: string; signal?: AbortSignal },
  ) => {
    const events = createAssistantMessageEventStream()
    // A stopped conversation (edit-and-resend aborts the turn) ends the
    // request at once; the gateway call already in flight finishes on its own
    // and its answer is dropped (its cost is still tracked by the gateway).
    let ended = false
    const signal = options?.signal
    const onAbort = () => {
      if (ended) return
      ended = true
      const error: AssistantMessage = { ...errorAssistantMessage(model, 'aborted'), stopReason: 'aborted' }
      events.push({ type: 'error', reason: 'aborted', error })
      events.end(error)
    }
    if (signal?.aborted) {
      onAbort()
      return events
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    void (async () => {
      try {
        const providerSessionId = options?.sessionId
        if (!providerSessionId) {
          throw new Error('durable gateway model call has no provider sessionId — cannot attribute billing')
        }
        const { userId, task, trace, finalStep } = await deps.resolveCall(providerSessionId)
        const currentTools = getCurrentTools(context.messages)
        const codec = buildToolNameCodec(collectContextToolNames(context))
        const { tools: selectedTools, truncated } = capToolsForModel(currentTools, modelMaxTools(model.id))
        const messages = toOpenAiMessages(context, codec)
        if (truncated) {
          if (messages[0]?.role === 'system') {
            messages[0] = { ...messages[0], content: `${messages[0].content}\n\n${TOOLS_CAPPED_SYSTEM_NOTE}` }
          } else {
            messages.unshift({ role: 'system', content: TOOLS_CAPPED_SYSTEM_NOTE })
          }
        }
        const tools = selectedTools.map((tool) => toOpenAiTool(tool, codec))
        // The question's budget is used up (question-budget.ts): this step answers, it calls nothing.
        if (finalStep) messages.push({ role: 'system', content: finalStep.note })
        const raw = await runInTrace(trace, () =>
          deps.complete({
            userId,
            messages,
            ...(tools.length > 0 ? { tools, ...(finalStep ? { toolChoice: 'none' as const } : {}) } : {}),
            temperature: GATEWAY_TEMPERATURE,
            maxTokens: model.maxTokens,
            aiSessionId: providerSessionId,
            task,
            ...(model.id === GATEWAY_MODEL_ID ? {} : { modelOverride: model.id }),
          }),
        )
        if (ended) return
        const answered = assistantMessageFromGatewayResponse(raw, model, providerSessionId, codec)
        const message = finalStep ? finalStepAnswer(answered) : answered
        ended = true
        if (message.stopReason === 'error') {
          const error = errorAssistantMessage(model, message.errorMessage ?? 'gateway error')
          events.push({ type: 'error', reason: 'error', error })
          events.end(error)
          return
        }
        emitMessage(events, message, message.stopReason as Extract<StopReason, 'stop' | 'length' | 'toolUse'>)
      } catch (err) {
        if (ended) return
        ended = true
        const error = errorAssistantMessage(model, err)
        events.push({ type: 'error', reason: 'error', error })
        events.end(error)
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
    })()
    return events
  }
  return {
    stream,
    streamSimple: (model, context, options) =>
      stream(model, context, options as { sessionId?: string } | undefined),
  }
}

/**
 * An ee-gateway model descriptor as it appears in the Models catalog: the chat slot
 * (GATEWAY_MODEL_ID, default) or one pool chat model by its pool id.
 */
export function gatewayModelDescriptor(id: string = GATEWAY_MODEL_ID): Model<string> {
  return {
    id,
    name: id === GATEWAY_MODEL_ID ? 'Orchestrator (EE LLM gateway)' : `${id} (EE LLM gateway)`,
    api: GATEWAY_API_ID,
    provider: GATEWAY_PROVIDER_ID,
    // The gateway owns the upstream URL; this field is never dialed.
    baseUrl: '',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8_192,
  }
}

/**
 * The Models catalog with the gateway-backed provider registered. Injectable
 * in tests: pass a fake `complete` — no HTTP anywhere.
 */
export function createGatewayModelCatalog(deps: GatewayModelDeps): Models {
  const models = createModels()
  models.setProvider(
    createProvider({
      id: GATEWAY_PROVIDER_ID,
      name: 'eigenEnterprise LLM gateway',
      auth: { apiKey: { name: 'EE gateway', resolve: async () => ({ auth: {} }) } },
      models: [gatewayModelDescriptor(), ...chatModels().map((m) => gatewayModelDescriptor(m.id))],
      api: createGatewayProviderApi(deps),
    }),
  )
  // On its own key a company runs any chat model of its provider; the gateway decides per call what may run.
  const known = models.getModel.bind(models)
  models.getModel = ((provider: string, id: string) =>
    known(provider, id) ?? (provider === GATEWAY_PROVIDER_ID ? gatewayModelDescriptor(id) : undefined)) as typeof models.getModel
  return models
}
