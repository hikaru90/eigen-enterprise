import type { AiTaskId } from '../../ai-usage/tasks'
import type { EngineContext, EngineToolListing, LoopEngine } from '../engine'
import type { KernelRegistry } from '../registry'
import { randomUUID } from 'node:crypto'
import { artifactOfToolOutcome } from '../../tool-steps/artifact'
import { summarizeToolInput, summarizeToolResult, toolStepTarget } from '../../tool-steps/summary'
import { KernelError } from '../errors'
import { delegatedPrincipal, type PersonDirectory } from '../principals'
import { approvalIdFromError, approvalPendingResult, toolErrorResult } from './tool-error'

/**
 * The 'durable' loop engine (plan/phase-durable.md D6): the turn loop is
 * pi-durable's — every input, model turn, tool call and answer is committed to
 * durable storage BEFORE anything is shown, and a crashed process resumes the
 * pending turn from its checkpoint. This module is the engine's kernel face:
 * it imports NO pi-durable — the harness port below is implemented (over
 * pi-durable) in $lib/server/agent, keeping the pinned packages behind the one
 * containment module (D1). What the harness inherits from the kernel is every
 * tool execution: the bridge's execute calls EngineContext.executeTool, so
 * permissions, approval gate, audit and vcs commits apply unchanged (D5).
 * Per D6 pi-durable storage is the history source for agents on this engine.
 */

/** One tool of a conversation's surface as the model sees it (no executor). */
export type DurableToolSurfaceEntry = {
  name: string
  description: string
  parametersJsonSchema: Record<string, unknown>
}

/**
 * One kernel tool as a durable-bridge tool spec: name/summary/schema from the
 * dispatch's fail-closed tool surface, execute through the kernel registry.
 */
export type DurableBridgeToolSpec = {
  name: string
  description: string
  parametersJsonSchema: Record<string, unknown>
  /** Execute through the kernel registry for this dispatch. Tool failures resolve as a structured {status:'error'} result (tool-error.ts), never a throw. */
  execute(args: Record<string, unknown>): Promise<unknown>
}

/** One settled durable turn, in kernel terms. */
export type SettledDurableTurn =
  /** `reasoning`: the model's reasoning for the reply, when the provider returned any. */
  | { status: 'done'; reply: string; reasoning?: string }
  | { status: 'unanswered'; reason: string; detail?: unknown }
  /** A steering input that joined the turn already running: that turn's reply answers it. */
  | { status: 'joined' }

export type DurableEngineConversation = {
  /** pi-durable conversation id (branded bigint, as text) — index + SSE surfaces. */
  readonly id: string
  /**
   * Submit one user input and wait for the durable run to settle. `ownerText`
   * (when the input was composed with injected context) is recorded with the
   * input entry for run feeds; the model still sees `content`. `turnId` tags
   * the input with the member turn it belongs to (edit-and-resend). `steer`: while a turn of this
   * conversation runs, place the input into that run at its next step boundary (pi-durable
   * `whenBusy: 'steer'`) instead of queueing a turn behind it; settles 'joined' when the running
   * turn's reply answers it. With no turn running it is an ordinary turn.
   */
  submitAndSettle(
    content: string,
    input?: { ownerText?: string; turnId?: string; steer?: boolean },
  ): Promise<SettledDurableTurn>
  /**
   * Stop whatever still runs, then omit the turn's inputs (from its first
   * input tagged `turnId`) and every later entry from the model context with
   * one recorded marker entry. Storage keeps them. Not found: KernelError
   * 'turn_not_editable'.
   */
  supersedeTurn(turnId: string, replacementTurnId: string): Promise<void>
}

/**
 * The harness port the engine consumes (implemented over pi-durable in
 * $lib/server/agent/durable-harness). `conversation` resolves the conversation
 * for the key — creating it with the given instructions + tool bridge and
 * recording the index row on first use, opening and reconfiguring it after.
 */
/**
 * A background run (plan/phase-software-factory.md §3.1): an ownerless durable
 * conversation with no request attached. Nobody awaits it; the harness drives
 * it to settle (and resumes it after a restart). Like every brain run it acts
 * as a PERSON (CB3: no background run without a person) — the person the
 * event concerns, recorded in the conversation index; its tools execute
 * through the kernel registry as that person via the brain.
 */
export type BackgroundRunInput = {
  /** Unique conversation key (e.g. `factory:<itemId>`); a key already indexed fails loud. */
  conversationKey: string
  agentId: string
  /** What the run's model calls are for. */
  task: AiTaskId
  /** The member id of the person every tool call of this run acts as (recorded, survives restarts); they pay for its model calls. */
  personId: string
  /** The run's system prompt (persona + discipline). */
  instructions: string
  /** The initial user input that starts the run. */
  prompt: string
  /** The tool surface the run may use (recorded; re-registered on reopen). */
  tools: DurableToolSurfaceEntry[]
}

export type BackgroundRunHandle = {
  /** pi-durable conversation id (branded bigint, as text). */
  conversationId: string
  conversationKey: string
  /** pi-durable submission id of the initial prompt (as text). */
  submissionId: string
}

/** One tool call of a background run, routed to the recorded person. */
export type BackgroundToolCall = {
  personId: string
  agentId: string
  tool: string
  args: Record<string, unknown>
}

/**
 * Executes a background run's tool call as its recorded person (via the
 * brain). Resolves to the model-visible result (structured tool errors
 * included), never throws for a tool-side failure.
 */
export type BackgroundToolExecutor = (call: BackgroundToolCall) => Promise<unknown>

/**
 * `<agentId>:<sessionId>` — one durable conversation per (agent, session). A session id may
 * hold colons (a co-worker's `coworker:<coworkerId>:<conversationId>:<threadRootId>`); an agent
 * id never does, so a key splits at its first colon and two pairs never share a key.
 */
export function durableConversationKey(agentId: string, sessionId: string): string {
  if (agentId.trim() === '' || agentId.includes(':')) {
    throw new KernelError(
      'invalid_input',
      `durable conversation keys need an agent id without ":" (got ${JSON.stringify(agentId)}) — it could alias another agent's key`,
    )
  }
  if (sessionId === '') {
    throw new KernelError('invalid_input', `durable conversation of agent ${agentId} needs a session id`)
  }
  return `${agentId}:${sessionId}`
}

/**
 * A run's system prompt as the harness applies it: `engine` = the engine instance's prompt,
 * written when the conversation is created and never rewritten (the company brain's one
 * prompt); `run` = this run's own (assembled per turn), written onto the conversation on every
 * turn before the input.
 */
export type DurableInstructions = { source: 'engine' | 'run'; text: string }

/**
 * The chat model a conversation runs on, written onto it on every turn: `chat-slot` = the
 * company's chat slot (gateway routing — the brain); `pool` = one chat model of the vetted
 * pool (an AI co-worker's own model), refused loud when it is not in the pool.
 */
export type DurableModelChoice = { kind: 'chat-slot' } | { kind: 'pool'; modelId: string }

/** Inverse of durableConversationKey for a known agent; any other key fails loud. */
export function sessionIdOfConversationKey(agentId: string, conversationKey: string): string {
  const prefix = `${agentId}:`
  if (!conversationKey.startsWith(prefix) || conversationKey.length === prefix.length) {
    throw new Error(`${conversationKey} is not a conversation key of agent ${agentId}`)
  }
  return conversationKey.slice(prefix.length)
}

export type DurableEngineHarness = {
  conversation(input: {
    /** `<agentId>:<sessionId>` — one durable conversation per pair. */
    conversationKey: string
    agentId: string
    /** Gateway billing identity this conversation's model calls resolve to. */
    llmUserId: string
    /** What the conversation's model calls are for (the agent's declared task). */
    task: AiTaskId
    /** The run's system prompt and how it is applied (see DurableInstructions). */
    instructions: DurableInstructions
    /** The run's chat model (see DurableModelChoice). */
    model: DurableModelChoice
    /** The dispatch's fresh tool bridge — configured onto the conversation. */
    tools: DurableBridgeToolSpec[]
  }): Promise<DurableEngineConversation>
  /** Start a background run (see BackgroundRunInput); resolves once it is durably admitted. */
  startBackgroundRun(input: BackgroundRunInput): Promise<BackgroundRunHandle>
}

export type DurableLoopEngineOptions = {
  harness: DurableEngineHarness
  /** Persona preamble handed to the durable run as the agent's instructions. */
  instructions: string
}

const MAX_RUN_ERROR_DETAIL_LENGTH = 240
const SENSITIVE_DETAIL_KEY = /(?:key|token|secret)$/i
const SENSITIVE_DETAIL_EXACT = new Set(['authorization', 'credentials'])

function isSensitiveDetailKey(key: string): boolean {
  const lower = key.toLowerCase()
  return (
    SENSITIVE_DETAIL_EXACT.has(lower) ||
    lower.includes('password') ||
    SENSITIVE_DETAIL_KEY.test(lower)
  )
}

function redactDetailValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => redactDetailValue(item, seen))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = isSensitiveDetailKey(k) ? '[REDACTED]' : redactDetailValue(v, seen)
  }
  return out
}

function truncateRunErrorDetail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= MAX_RUN_ERROR_DETAIL_LENGTH) return trimmed
  return `${trimmed.slice(0, MAX_RUN_ERROR_DETAIL_LENGTH - 3)}...`
}

function formatDurableRunDetail(detail: unknown): string {
  if (typeof detail === 'string') return truncateRunErrorDetail(detail)
  if (detail && typeof detail === 'object' && 'message' in detail) {
    const msg = (detail as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return truncateRunErrorDetail(msg)
    }
  }
  try {
    const redacted = redactDetailValue(detail, new WeakSet())
    const serialized = JSON.stringify(redacted)
    return truncateRunErrorDetail(serialized ?? String(detail))
  } catch {
    return truncateRunErrorDetail(String(detail))
  }
}

/** The durable run ended without an answer (pi-durable unanswered reason). */
export class DurableRunError extends Error {
  readonly reason: string
  readonly detail: unknown

  constructor(reason: string, detail?: unknown) {
    const formatted = detail === undefined ? '' : formatDurableRunDetail(detail)
    super(
      formatted
        ? `durable agent run ended without an answer: ${reason}: ${formatted}`
        : `durable agent run ended without an answer: ${reason}`,
    )
    this.name = 'DurableRunError'
    this.reason = reason
    this.detail = detail
  }
}

/** Best-effort surface event; a throwing sink must never break the run. */
function emitSurfaceEvent(
  ctx: EngineContext,
  event: Parameters<NonNullable<EngineContext['surfaceEvent']>>[0],
): void {
  if (!ctx.surfaceEvent) return
  try {
    ctx.surfaceEvent(event)
  } catch {
    // best-effort channel — the run still settles durably
  }
}

/**
 * One tool's bridge execute: through the kernel registry via
 * EngineContext.executeTool — never around it. Approval-required errors become
 * the structured approval_pending result (tool-error.ts), so the
 * orchestrator's approval wording is engine-independent. Every other
 * rejection of executeTool becomes a structured {status:'error'} tool result
 * (with remediation where the kernel knows it) so the agent can fix it and
 * retry — see tool-error.ts for the tool-vs-infrastructure boundary.
 * Infrastructure failures (harness, storage, gateway) never pass through here
 * and still fail the run loud.
 */
async function kernelToolOutcome(
  toolName: string,
  run: () => Promise<unknown>,
  onApproval?: (approvalId: string, tool: string) => void,
): Promise<unknown> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof KernelError && err.code === 'approval_required') {
      const approvalId = approvalIdFromError(err)
      // The gated tool, which a meta tool (the brain's `ee`) names in the error's details.
      const gated = typeof err.details?.tool === 'string' ? err.details.tool : toolName
      onApproval?.(approvalId, gated)
      return approvalPendingResult(gated)
    }
    return toolErrorResult(toolName, err)
  }
}

/** At most this many tool calls run in one turn (one dispatch); a runaway loop stops there. */
export const MAX_TOOL_CALLS_PER_TURN = 40

/**
 * Per-dispatch bookkeeping of the tool calls of one turn (owner, 2026-12-10: limit retries, track
 * errors). Keys are structure only — the tool name and its arguments as canonical JSON — never
 * the meaning of anything.
 */
type TurnToolLedger = {
  calls: number
  /**
   * tool + canonical args → the error the call returned, since the turn's last successful call. A
   * success clears it: it may have changed what the failed call depends on (the self-repair flow —
   * kernel.module_activate, then the same call again — must still work).
   */
  failed: Map<string, { code: string; message: string }>
}

/** JSON with object keys sorted, so the same arguments in another key order are the same call. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function isToolError(outcome: unknown): outcome is { status: 'error'; code: string; message: string } {
  return (
    !!outcome &&
    typeof outcome === 'object' &&
    (outcome as { status?: unknown }).status === 'error' &&
    typeof (outcome as { code?: unknown }).code === 'string'
  )
}

/**
 * The turn's guard in front of every tool execution: the same call (tool + arguments) that
 * already failed — with no successful call since — is not run again; the model gets the earlier error back with the
 * instruction to change something — and past MAX_TOOL_CALLS_PER_TURN nothing more runs. Both
 * answers are structured tool errors (the model explains or changes course); each failure is
 * logged with its tool and code (metadata only, never arguments or results).
 */
async function guardedToolCall(
  ledger: TurnToolLedger,
  agentId: string,
  toolName: string,
  args: Record<string, unknown>,
  run: () => Promise<unknown>,
): Promise<unknown> {
  const key = `${toolName}\u0000${canonicalJson(args)}`
  const earlier = ledger.failed.get(key)
  if (earlier) {
    console.warn('[durable] repeated failing tool call refused', { agent: agentId, tool: toolName, code: earlier.code })
    return {
      status: 'error',
      tool: toolName,
      code: 'repeated_failed_call',
      message: `This exact call already failed in this turn (${earlier.code}: ${earlier.message}). It was not run again. Change the arguments, use another tool, or tell the person what is missing.`,
    }
  }
  if (ledger.calls >= MAX_TOOL_CALLS_PER_TURN) {
    console.warn('[durable] tool call budget of the turn used up', { agent: agentId, tool: toolName, calls: ledger.calls })
    return {
      status: 'error',
      tool: toolName,
      code: 'turn_tool_budget_used',
      message: `This turn already ran ${MAX_TOOL_CALLS_PER_TURN} tool calls; no more run in it. Answer with what you have and say what is still open.`,
    }
  }
  ledger.calls++
  const outcome = await run()
  if (isToolError(outcome)) {
    ledger.failed.set(key, { code: outcome.code, message: outcome.message })
    console.warn('[durable] tool call failed', { agent: agentId, tool: toolName, code: outcome.code })
  } else {
    ledger.failed.clear()
  }
  return outcome
}

/**
 * One tool's bridge execute, shown on the surface as a step (proposal 6b91931f): a
 * `tool.preview` before it runs and a `tool.finished` after, both with secret-free
 * summaries only ($lib/tool-steps/summary) — never the full input or result.
 */
function bridgeExecute(
  toolName: string,
  ctx: EngineContext,
  ledger: TurnToolLedger,
): (args: Record<string, unknown>) => Promise<unknown> {
  return async (args) => {
    const stepId = randomUUID()
    const target = toolStepTarget(toolName, args)
    emitSurfaceEvent(ctx, {
      type: 'tool.preview',
      stepId,
      tool: target.tool,
      inputSummary: summarizeToolInput(target.input),
    })
    const outcome = await guardedToolCall(ledger, ctx.agent.id, toolName, args, () =>
      kernelToolOutcome(
        toolName,
        () => ctx.executeTool(toolName, args),
        (approvalId, tool) => emitSurfaceEvent(ctx, { type: 'approval.required', tool, approvalId }),
      ),
    )
    const result = summarizeToolResult(outcome)
    const artifact = result.failed ? null : artifactOfToolOutcome(target.tool, outcome)
    emitSurfaceEvent(ctx, {
      type: 'tool.finished',
      stepId,
      tool: target.tool,
      failed: result.failed,
      ...(result.correctable ? { correctable: true } : {}),
      resultSummary: result.summary,
      ...(artifact ? { artifact } : {}),
    })
    return outcome
  }
}

/**
 * The production BackgroundToolExecutor: resolve the recorded person from the
 * member directory NOW (their current roles — a person demoted since the run
 * started has only what they have today) and execute through
 * KernelRegistry.execute as that person via the brain — the same permission /
 * approval / audit / vcs path a live dispatch takes. A person who is no
 * longer a member is a structured `unknown_principal` tool error naming them:
 * the call never runs as anyone else.
 */
export function createPersonToolExecutor(deps: {
  registry: KernelRegistry
  people: PersonDirectory
}): BackgroundToolExecutor {
  return async (call) => {
    const person = await deps.people.personById(call.personId)
    if (!person) {
      return toolErrorResult(
        call.tool,
        new KernelError(
          'unknown_principal',
          `background run person ${call.personId} (agent ${call.agentId}) is no longer a member — tool ${call.tool} was not run`,
          { principalId: call.personId },
        ),
      )
    }
    const requestId = randomUUID()
    return kernelToolOutcome(call.tool, () =>
      deps.registry.execute(call.tool, call.args, {
        principal: delegatedPrincipal(person, call.agentId),
        requestId,
      }),
    )
  }
}

/**
 * Stateless per run: the tool bridge is rebuilt from the dispatch's surface
 * and the conversation reconfigured with it. Conversation memory lives in
 * pi-durable storage — one durable conversation per (agentId, sessionId).
 */
export class DurableLoopEngine implements LoopEngine {
  private readonly harness: DurableEngineHarness
  private readonly instructions: string

  constructor(options: DurableLoopEngineOptions) {
    if (!options.harness) {
      throw new KernelError(
        'invalid_input',
        'DurableLoopEngine requires a harness (the pi-durable port) — none was injected.',
      )
    }
    if (!options.instructions || options.instructions.trim() === '') {
      throw new KernelError(
        'invalid_input',
        'DurableLoopEngine requires instructions (the agent persona prompt) — none was injected.',
      )
    }
    this.harness = options.harness
    this.instructions = options.instructions
  }

  /** The person's conversation for (agent, session), configured with this dispatch's tool bridge. */
  private openConversation(sessionId: string, ctx: EngineContext): Promise<DurableEngineConversation> {
    // One ledger per dispatch (one turn): the repeat and budget guards count this turn's calls only.
    const ledger: TurnToolLedger = { calls: 0, failed: new Map() }
    // Sorted by name: the tool list is part of every request's cached prefix, so its order must
    // not depend on the order modules happened to register in (a reorder re-sends every tool).
    const tools: DurableBridgeToolSpec[] = [...ctx.listTools()]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((listing: EngineToolListing) => ({
        name: listing.name,
        description: listing.summary,
        parametersJsonSchema: listing.inputJsonSchema as Record<string, unknown>,
        execute: bridgeExecute(listing.name, ctx, ledger),
      }))
    return this.harness.conversation({
      conversationKey: durableConversationKey(ctx.agent.id, sessionId),
      agentId: ctx.agent.id,
      // The principal the run acts as pays for it (the person, or the self-acting agent).
      llmUserId: ctx.llmUserId,
      task: ctx.agent.task,
      instructions: this.runInstructions(ctx),
      model: ctx.agent.modelId === undefined ? { kind: 'chat-slot' } : { kind: 'pool', modelId: ctx.agent.modelId },
      tools,
    })
  }

  /** The engine's own prompt, or the one the runtime assembled for this turn. */
  private runInstructions(ctx: EngineContext): DurableInstructions {
    const instructions = ctx.instructions
    if (instructions?.kind === 'engine-default') return { source: 'engine', text: this.instructions }
    if (instructions?.kind === 'own' && instructions.text.trim() !== '') return { source: 'run', text: instructions.text }
    throw new KernelError(
      'invalid_instructions',
      `durable run of agent ${ctx.agent.id} names no instructions (expected 'engine-default' or its own text)`,
    )
  }

  async run(sessionId: string, input: string, ctx: EngineContext): Promise<string> {
    const conversation = await this.openConversation(sessionId, ctx)

    const settled = await conversation.submitAndSettle(input, {
      ...(ctx.ownerText !== undefined ? { ownerText: ctx.ownerText } : {}),
      ...(ctx.turnId !== undefined ? { turnId: ctx.turnId } : {}),
      ...(ctx.steer !== undefined ? { steer: true } : {}),
    })
    if (settled.status === 'unanswered') {
      throw new DurableRunError(settled.reason, settled.detail)
    }
    if (settled.status === 'joined') {
      if (!ctx.steer) {
        throw new DurableRunError('joined', 'an input that did not ask to steer joined a running turn')
      }
      // The running turn's reply answers this input; its caller records it, not this one.
      ctx.steer.onJoined()
      return ''
    }

    // The model's reasoning goes out before the reply, as a step the chat can show.
    if (ctx.surfaceEvent && settled.reasoning) {
      try {
        ctx.surfaceEvent({ type: 'thinking', content: settled.reasoning })
      } catch {
        // best-effort channel — the reply still returns through the harness
      }
    }

    // Surface completeness: no gateway streaming yet (follow-up) — the final
    // reply is emitted as ONE delta, one answer per turn.
    if (ctx.stream && settled.reply) {
      try {
        ctx.stream(settled.reply)
      } catch {
        // best-effort channel — the reply still returns through the harness
      }
    }
    return settled.reply
  }

  async supersedeTurn(
    sessionId: string,
    turnId: string,
    replacementTurnId: string,
    ctx: EngineContext,
  ): Promise<void> {
    if (!turnId || !replacementTurnId || turnId === replacementTurnId) {
      throw new KernelError(
        'invalid_input',
        `supersedeTurn needs two different turn ids (got ${JSON.stringify(turnId)} → ${JSON.stringify(replacementTurnId)})`,
      )
    }
    // The conversation as the person's own dispatch opens it (CB3: another
    // person's key is refused there).
    const conversation = await this.openConversation(sessionId, ctx)
    await conversation.supersedeTurn(turnId, replacementTurnId)
  }
}
