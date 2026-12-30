import type { DurableConversationIndex, DurableConversationRow } from './conversation-index'
import { mkdirSync, openSync, readFileSync, unlinkSync, writeSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import type { AiTaskId } from '$lib/ai-usage/tasks'
import type {
  BackgroundRunHandle,
  BackgroundRunInput,
  BackgroundToolExecutor,
  DurableBridgeToolSpec,
  DurableEngineConversation,
  DurableEngineHarness,
  DurableInstructions,
  DurableModelChoice,
  DurableToolSurfaceEntry,
  SettledDurableTurn,
} from '$lib/kernel/engines/durable'
import { DurableRunError } from '$lib/kernel/engines/durable'
import { KernelError } from '$lib/kernel/errors'
import {
  captureTrace,
  freshTrace,
  getCurrentTraceGroupId,
  runInTrace,
  trackTraceWork,
  type CapturedTrace,
} from '$lib/server/activity/trace-context'
import { withoutImageBytes } from '$lib/kernel/tool-image'
import { EmptyReplyError, emptyReplyCause, type FinalMessageStop } from '$lib/server/llm/empty-reply'
import { CONTENT_BLOCKED, LlmContentBlockedError } from '$lib/server/llm/errors'
import { compactionExtension } from './compaction-summary'
import { dbScopedGatewayComplete } from './db-scoped-complete'
import {
  OWNER_INPUT_ENTRY_KIND,
  TURN_FAILED_ENTRY_KIND,
  TURN_SUPERSEDED_ENTRY_KIND,
  type OwnerInputEntryData,
  type TurnFailedEntryData,
  type TurnSupersededEntryData,
} from './entry-kinds'
import {
  createGatewayModelCatalog,
  GATEWAY_MODEL_ID,
  GATEWAY_PROVIDER_ID,
  type GatewayCompleteFn,
} from './gateway-model'
import { legacyOnboardingExtension } from './legacy-onboarding-block'
import type { QuestionBudget } from './question-budget'
import { shapeToolResult } from './tool-result-shape'
import {
  BACKGROUND_CONTEXT,
  Harness,
  Type,
  createRegistry,
  defineExtension,
  defineTool,
  openNodeSqliteStorage,
  watchEvents,
  type AgentEventStream,
  type Conversation,
  type ConversationId,
  type DurableHarness,
  type SettledSubmissionRecord,
  type ToolRegistration,
} from './pi-durable'

/**
 * The process-wide durable agent harness (plan/phase-durable.md D2/D3):
 * one SQLite file per company, one exclusive owner per file, one harness per
 * process lifetime. Opened lazily on first dispatch — boot never opens it (the
 * health gate stays DB-ping only) — and cached on globalThis so HMR
 * re-compositions reuse the open harness instead of racing for the SQLite
 * lock. There is no graceful-close handler: recovery-on-reopen IS the feature.
 */

/** Tools of one installed kernel bridge extension (replaced in place per dispatch). */
const KERNEL_TOOL_EXTENSION = 'ee-kernel-tools'

/**
 * Cost settings of every durable conversation (owner, 2026-12-10: assistant cost ÷10).
 *
 * - Compaction: pi-durable's defaults compact in the background only above ~80k tokens (128k
 *   window − 16k reserve − 32k background margin), so a chat's context saw-toothed between ~20k
 *   and ~80k and every model call re-sent ~50k tokens. Background compaction now starts at ~48k
 *   (112k blocking − 64k) and keeps ~16k of recent turns verbatim; the window and the reserve stay.
 * - Retry: off. The gateway already retries transient failures (llm-client, up to 3 attempts);
 *   a durable retry on top repeated the same failing request up to 4 × 3 times.
 */
export const DURABLE_COST_SETTINGS = {
  compaction: { backgroundTokens: 64_000, keepRecentTokens: 16_000 },
  retry: { enabled: false },
} as const

/**
 * A tool result the model sees is at most this many characters (~2k tokens). It stays in the
 * conversation, so every character is paid as new input once and re-sent on every later step.
 * A larger result is shaped structurally (tool-result-shape.ts: long texts clipped, long lists
 * cut, valid JSON) and ends with one line saying how to ask for more — one item by its id, a
 * limit/offset or page, a narrower query.
 */
export const MAX_TOOL_RESULT_CHARS = 8_000

/** The model-visible text of a tool result: its JSON, shaped to MAX_TOOL_RESULT_CHARS when larger. */
export function toolResultText(result: unknown): string {
  return shapeToolResult(withoutImageBytes(result), MAX_TOOL_RESULT_CHARS)
}

const LOCK_POLL_MS = 100
/**
 * Long enough to outlast a blue-green handover: the old slot holds the lock
 * until ee drains it, seconds after the edge switched to the new slot.
 */
const LOCK_RETRY_WINDOW_MS = 30_000

/**
 * Storage dir resolution (D2): EE_AGENT_STATE_DIR if set; else
 * `${EE_STATE_DIR}/agent` when the ee substrate injected EE_STATE_DIR
 * (StateDirectory survives blue-green redeploys; the release tree is
 * read-only); else fail loud — no default location, ever.
 */
export function resolveAgentStateDir(env: Record<string, string | undefined>): string {
  const explicit = env.EE_AGENT_STATE_DIR?.trim()
  if (explicit) return explicit
  const substrate = env.EE_STATE_DIR?.trim()
  if (substrate) return join(substrate, 'agent')
  throw new Error(
    'durable agent storage is not configured: set EE_AGENT_STATE_DIR to a writable directory for agent state, or run under the ee substrate which injects EE_STATE_DIR (state then lives at $EE_STATE_DIR/agent). Refusing to guess — the agent transcript must never land in a default location.',
  )
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export type AgentStateLock = {
  path: string
  pid: number
}

function writeLock(path: string, pid: number): AgentStateLock {
  const fd = openSync(path, 'wx')
  try {
    writeSync(fd, String(pid))
  } finally {
    closeSync(fd)
  }
  return { path, pid }
}

/**
 * Single-owner guard (D3): pi-durable has no cross-process locking — two open
 * harnesses on one SQLite file corrupt each other via id-mint collisions. The
 * host takes a pid-stamped exclusive lockfile first: a live owner fails the
 * acquisition loud after a bounded retry window; a dead owner's lock is stolen.
 */
export async function acquireAgentStateLock(
  dir: string,
  options: { retryWindowMs?: number; pollMs?: number; pid?: number } = {},
): Promise<AgentStateLock> {
  const path = join(dir, 'agent.lock')
  const pid = options.pid ?? process.pid
  const deadline = Date.now() + (options.retryWindowMs ?? LOCK_RETRY_WINDOW_MS)
  const pollMs = options.pollMs ?? LOCK_POLL_MS

  for (;;) {
    try {
      return writeLock(path, pid)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }

    let ownerPid: number | undefined
    try {
      const raw = readFileSync(path, 'utf-8').trim()
      ownerPid = /^\d+$/.test(raw) ? Number(raw) : undefined
    } catch {
      ownerPid = undefined
    }

    if (ownerPid === pid) {
      // Our own stamp (a previous open in this process failed after locking): reuse it.
      return { path, pid }
    }

    if (ownerPid !== undefined && isPidAlive(ownerPid)) {
      if (Date.now() >= deadline) {
        throw new Error(
          `durable agent state is owned by pid ${ownerPid} (lock file ${path}): another live process is running the durable harness over this state directory. Stop that process first — never delete the lock while its owner is alive.`,
        )
      }
      // Async wait: a blocking wait here would freeze every request on this server.
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))))
      continue
    }

    // Dead owner (or unreadable/garbage stamp): steal the lock, loudly marked.
    console.warn(
      `[durable] stealing stale agent lock at ${path}${ownerPid === undefined ? ' (unreadable pid stamp)' : ` (owner pid ${ownerPid} is dead)`}`,
    )
    unlinkSync(path)
  }
}

export function releaseAgentStateLock(lock: AgentStateLock): void {
  try {
    const raw = readFileSync(lock.path, 'utf-8').trim()
    if (raw === String(lock.pid)) unlinkSync(lock.path)
  } catch {
    // already gone
  }
}

export type DurableHarnessDeps = {
  /**
   * Composition-root env (boot convention: injectable, defaults to
   * process.env). Read ONCE here for the storage dir — the harness is a
   * process-lifetime singleton.
   */
  env: Record<string, string | undefined>
  /** The Postgres conversation index (D7) — attribution + conversation lookup. */
  index: DurableConversationIndex
  /** Overrides the gateway completion call (tests inject fakes; never a real LLM). */
  complete?: GatewayCompleteFn
  /** The language a person reads generated text in (compaction summaries); default: their preferred language. */
  outputLanguage?: (userId: string) => Promise<string>
  /** Failure reporter (default: console.error with the [durable] prefix). */
  onReport?: (error: unknown) => void
  /**
   * Executes a BACKGROUND run's tool call as its recorded principal (kernel
   * registry: permission / approval / audit). Required — background runs have
   * no live request to borrow a principal from.
   */
  runAsPrincipal: BackgroundToolExecutor
  /**
   * D9: a CHAT turn that settled with no live request (it was resumed after a
   * restart) hands its reply here so the chat bubble appears. Must be
   * idempotent on `answerKey`.
   */
  mirrorResumedChatTurn: (turn: ResumedChatTurn) => Promise<void>
  /**
   * Wish 7cab338c: a CHAT turn settled done and the chat has no name yet (neither the
   * person's nor the model's) — name it from this exchange. Started after the turn, never
   * awaited by it; a failure is reported (onReport) and the next exchange tries again.
   */
  onChatExchange: (exchange: { row: DurableConversationRow; person: string; reply: string }) => Promise<void>
  /**
   * Wishes e4b3ffab / 7cab338c: a CHAT conversation's compaction summary was written — mark
   * the place in the chat transcript and name the chat again from the summary. Never holds
   * up or fails the compaction; a failure is reported (onReport).
   */
  onChatCompacted: (compacted: { row: DurableConversationRow; summary: string }) => Promise<void>
  /**
   * The company brain's reply budget (question-budget.ts): asked before every model step; a
   * question that reached its step or cost limit gets its last step (no tool call, a harness note).
   */
  questionBudget: QuestionBudget
}

/** A manual compaction's outcome (assistant.conversation_compact). */
export type CompactOutcome =
  /** Older turns are summarized; the summary heads the model's context from now on. */
  | 'compacted'
  /** The conversation is still short: nothing older than the recent turns to summarize. */
  | 'nothing_to_compact'

/** A chat turn that settled after a restart, with nobody waiting for it (D9). */
export type ResumedChatTurn = {
  conversationKey: string
  agentId: string
  /** The chat's human (the gateway billing identity of the conversation). */
  llmUserId: string
  piConversationId: string
  /** `<piConversationId>:<answerEntryId>` — stable idempotency key of the reply. */
  answerKey: string
  reply: string
}

export type DurableHarnessBox = {
  /** The open pi-durable harness (typed; keep pi-durable types in this module). */
  harness: DurableHarness
  /** The Postgres conversation index this harness attributes through. */
  index: DurableConversationIndex
  /** Resolved storage directory (for ops/health surfaces). */
  readonly stateDir: string
  /** Live event stream of one conversation (the D8 multiplayer slice). */
  events(conversationId: number): Promise<AgentEventStream>
  /** The engine-facing port: one conversation per (agentId, sessionId), plus background runs. */
  readonly engineHarness: DurableEngineHarness
  /** Wait for one submission (e.g. a background run's prompt) to settle. */
  waitForSubmission(submissionId: string): Promise<SettledDurableTurn>
  /**
   * Compact one conversation now (e4b3ffab: the "Compact" action): older turns become a
   * summary in the model's context; storage and the chat transcript keep everything. Waits
   * until the summary is written (it takes effect at once when idle, else at the next turn
   * boundary). A failed summary throws.
   */
  compact(piConversationId: string, instructions?: string): Promise<CompactOutcome>
}

/** Production: the person's preferred language, read inside their own RLS session (no request is in scope). */
export async function defaultOutputLanguage(userId: string): Promise<string> {
  const { withDbUser } = await import('$lib/server/db')
  const { userOutputLanguage } = await import('$lib/server/llm/user-language')
  return withDbUser(userId, () => userOutputLanguage(userId))
}

async function openDurableHarness(deps: DurableHarnessDeps): Promise<DurableHarnessBox> {
  const stateDir = resolveAgentStateDir(deps.env)
  mkdirSync(stateDir, { recursive: true })
  const lock = await acquireAgentStateLock(stateDir)
  try {
    const box = await openLocked(deps, stateDir)
    durableHost.__eeDurableLock = lock
    return box
  } catch (err) {
    releaseAgentStateLock(lock)
    throw err
  }
}

async function openLocked(deps: DurableHarnessDeps, stateDir: string): Promise<DurableHarnessBox> {
  const storage = await openNodeSqliteStorage(join(stateDir, 'agent.sqlite'), { prefix: 'pi_' })

  const index = deps.index
  const complete = deps.complete ?? dbScopedGatewayComplete

  /**
   * Whose reply a conversation's work belongs to (plan/reply-cost-complete.md). pi-durable drives
   * every conversation from ONE process-wide scheduler: a model call or tool body runs in
   * whatever async context happened to start the scheduler's drain — with concurrent turns,
   * another reply's trace. So the trace is carried explicitly: each turn records its trace by pi
   * conversation id here (captured where the turn is submitted, inside its dispatch), and every
   * scheduler-driven piece of that conversation — the model call, the tool bodies, the title,
   * a compaction — runs inside it. Cleared when the turn settles.
   */
  const turnTraces = new Map<string, CapturedTrace>()
  /**
   * The latest turn's trace per conversation, kept after it settled: a background compaction
   * starts after the turn that grew the context past the threshold and belongs to it.
   */
  const lastTurnCause = new Map<string, string>()
  /** A manual compaction's cause (the reply whose tool asked for it, else its own fresh trace). */
  const manualCompactionCause = new Map<string, string>()

  /**
   * The trace a conversation's model call runs under: a background run's own trace, the live
   * turn's, or — a call with no known turn (none should happen; a resumed turn has its own trace
   * set at open) — a fresh trace. Never the ambient one, which may be another conversation's.
   */
  function conversationTrace(piConversationId: string): CapturedTrace {
    return backgroundRuns.get(piConversationId)?.trace ?? turnTraces.get(piConversationId) ?? freshTrace()
  }

  /** The cause a compaction of this conversation is counted under (see the maps above). */
  function compactionCause(piConversationId: string): string {
    return (
      manualCompactionCause.get(piConversationId) ??
      backgroundRuns.get(piConversationId)?.trace.groupId ??
      lastTurnCause.get(piConversationId) ??
      // Nothing in this process caused it (e.g. a compaction resumed after a restart): its own trace.
      freshTrace().groupId
    )
  }

  const models = createGatewayModelCatalog({
    complete,
    resolveCall: async (providerSessionId) => {
      const row = await index.resolveByProviderSession(providerSessionId)
      if (!row) {
        throw new Error(
          `no durable conversation is indexed for provider session ${providerSessionId} — refusing an anonymous model call (the conversation index is the billing attribution source)`,
        )
      }
      if (!row.task) {
        throw new Error(
          `durable conversation ${row.conversationKey} has no AI task recorded — refusing an unnamed model call (its next dispatch records one)`,
        )
      }
      const trace = conversationTrace(row.piConversationId)
      const finalStep = await deps.questionBudget.beforeStep(row, trace)
      return { userId: row.llmUserId, task: row.task, trace, ...(finalStep ? { finalStep } : {}) }
    },
  })

  const registry = createRegistry()
  // Wish d0a0c775: compaction summaries are written in the person's language and script-checked.
  registry.install(
    compactionExtension({
      complete,
      conversation: (piConversationId) => index.resolveByPiConversationId(piConversationId),
      language: deps.outputLanguage ?? defaultOutputLanguage,
      cause: compactionCause,
      onSummary: ({ conversationId, summary, cause }) => {
        // The new name is part of the compaction's cost: counted as open work of the same cause.
        void trackTraceWork(cause, async () => {
          const row = await index.resolveByPiConversationId(conversationId)
          if (!row || row.runPrincipalId !== null) return // background runs have no chat to mark or name
          await deps.onChatCompacted({ row, summary })
        }).catch((err: unknown) => {
          report(new Error(`could not mark or rename compacted conversation ${conversationId}`, { cause: err }))
        })
      },
    }),
  )
  // Round 5: history stored with the retired onboarding block replays without it.
  registry.install(legacyOnboardingExtension())
  const harness = await Harness.open(
    storage,
    {
      models,
      registry,
      settings: DURABLE_COST_SETTINGS,
      onReport:
        deps.onReport ??
        ((error: unknown) => {
          console.error('[durable] report:', error)
        }),
    },
    BACKGROUND_CONTEXT,
  )
  // harness.resume() runs at the END of this function: the tool bridge of
  // every background run and the resumed-turn watchers must exist first.

  // pi-durable ids are branded safe integers — String() and Number() round-trip.
  function asConversationId(id: number | string): ConversationId {
    return Number(id) as unknown as ConversationId
  }

  /**
   * Install (or replace in place) the kernel tool bridge extension from this
   * dispatch's surface, and return the registrations to configure the
   * conversation with. Args are validated against the kernel tool's JSON
   * Schema (zod v4 output, wrapped as a TypeBox schema); the model-visible
   * result text matches what durable feeds.
   */
  /**
   * Conversation-scoped tool routing. The registry holds ONE kernel bridge
   * extension with every tool name any dispatch has offered (it only grows), and
   * each conversation is configured with exactly its own dispatch's fail-closed
   * subset. A call executes through the bridge of the dispatch that currently
   * owns ITS conversation (api.conversationId) — never through another user's
   * closures. A call with no live dispatch (resumed after a restart) does not
   * run: there is no principal to run it as, so it reports that instead.
   */
  const activeBridges = new Map<string, Map<string, DurableBridgeToolSpec>>()
  const knownTools = new Map<string, DurableToolSurfaceEntry>()
  /**
   * Names registered at open only so a restart-interrupted chat tool call
   * resolves to the bridge (and reports not_run) instead of pi-durable's
   * tool_unavailable. The first real surface carrying the name replaces it.
   */
  const placeholderTools = new Set<string>()
  /**
   * Background runs by pi conversation id: their tools execute as the RECORDED
   * principal (index row), live or resumed after a restart — never through a
   * chat request's closures.
   */
  const backgroundRuns = new Map<
    string,
    {
      personId: string
      agentId: string
      tools: Set<string>
      /**
       * The run's own trace (one per run in this process): no reply caused it, so its model calls
       * and tools never land on whichever reply's trace is ambient in the scheduler.
       */
      trace: CapturedTrace
    }
  >()

  function notRun(why: string) {
    return {
      output: [{ type: 'text' as const, text: JSON.stringify({ status: 'not_run', message: why }) }],
      isError: true,
    }
  }

  function bridgeTool(spec: DurableToolSurfaceEntry): ToolRegistration {
    return defineTool({
      name: spec.name,
      description: spec.description,
      parameters: Type.Unsafe<Record<string, unknown>>(spec.parametersJsonSchema),
      execute: async (args, api) => {
        const conversationId = String(api.conversationId)
        const background = backgroundRuns.get(conversationId)
        if (background) {
          if (!background.tools.has(spec.name)) {
            return notRun(`tool ${spec.name} is not in this background run's tool surface`)
          }
          const result = await runInTrace(background.trace, () =>
            deps.runAsPrincipal({
              personId: background.personId,
              agentId: background.agentId,
              tool: spec.name,
              args: args as Record<string, unknown>,
            }),
          )
          return { output: [{ type: 'text', text: toolResultText(result) }] }
        }
        const bridge = activeBridges.get(conversationId)
        const own = bridge?.get(spec.name)
        if (!own) {
          return notRun(
            bridge
              ? `tool ${spec.name} is not available to this conversation's current dispatch`
              : `tool ${spec.name} was interrupted by a server restart and was not run (no live request to run it as) — ask again`,
          )
        }
        // The tool body runs in its own turn's trace (set with the bridge), never the ambient one.
        const trace = turnTraces.get(conversationId)
        if (!trace) {
          throw new Error(`durable conversation ${conversationId} has a live tool bridge but no turn trace`)
        }
        const result = await runInTrace(trace, () => own.execute(args as Record<string, unknown>))
        return { output: [{ type: 'text', text: toolResultText(result) }] }
      },
    })
  }

  function installToolBridge(tools: DurableToolSurfaceEntry[]): ToolRegistration[] {
    let grew = false
    for (const spec of tools) {
      if (!knownTools.has(spec.name) || placeholderTools.delete(spec.name)) grew = true
      knownTools.set(spec.name, {
        name: spec.name,
        description: spec.description,
        parametersJsonSchema: spec.parametersJsonSchema,
      })
    }
    const all = [...knownTools.values()].map(bridgeTool)
    if (grew || all.length === 0) {
      registry.install(defineExtension({ name: KERNEL_TOOL_EXTENSION, tools: all }))
    }
    const byName = new Map(all.map((r) => [r.name, r]))
    return tools.map((t) => byName.get(t.name)!)
  }

  /** The answer entry's reply text, and the model's reasoning for it when the provider returned any. */
  function answerOf(conversation: Conversation, answerEntryId: number): Promise<{ reply: string; reasoning?: string }> {
    return (async () => {
      const page = await conversation.entries(
        {
          minEntryId: answerEntryId as never,
          maxEntryId: answerEntryId as never,
          order: 'ascending',
        },
        1,
        undefined,
        BACKGROUND_CONTEXT,
      )
      const entry = page.items[0]
      if (!entry) {
        throw new Error(
          `durable run settled done but answer entry ${answerEntryId} is missing from storage`,
        )
      }
      const message = entry.model?.[0]
      if (!message || message.role !== 'assistant') {
        throw new Error(`answer entry ${answerEntryId} does not carry an assistant message`)
      }
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
      const reasoning = message.content
        .map((block) => (block.type === 'thinking' ? block.thinking : ''))
        .filter((thinking) => thinking.trim() !== '')
        .join('\n\n')
      // Wish c37fcfe6: no text is an error with its cause (the message's own stop reason), never a stock sentence.
      if (!text.trim()) {
        const stop = message as FinalMessageStop
        if (stop.rawStopReason === CONTENT_BLOCKED) throw new LlmContentBlockedError(400, stop.errorMessage ?? CONTENT_BLOCKED)
        throw new EmptyReplyError(
          emptyReplyCause(message as FinalMessageStop),
          (message as FinalMessageStop).errorMessage,
        )
      }
      return reasoning === '' ? { reply: text } : { reply: text, reasoning }
    })()
  }

  async function conversation(input: {
    conversationKey: string
    agentId: string
    llmUserId: string
    task: AiTaskId
    instructions: DurableInstructions
    model: DurableModelChoice
    tools: DurableBridgeToolSpec[]
  }): Promise<DurableEngineConversation> {
    // A model outside the pool is refused here, before anything is created or submitted
    // (the gateway refuses it too — this keeps a bad id from becoming a retried, failed turn).
    const model = modelRef(input.model)
    // The bridge is refreshed per dispatch: the extension is replaced in place
    // (registry.install), then the conversation is configured with exactly
    // these tools — the model only ever sees the current fail-closed surface.
    const registrations = installToolBridge(input.tools)

    const existing = await index.resolveByConversationKey(input.conversationKey)
    if (existing) {
      // A conversation belongs to one person (CB3: sessions are per person and
      // per conversation). Another person's dispatch never continues it — its
      // history, and the person its model calls bill to, are not theirs.
      if (existing.llmUserId !== input.llmUserId) {
        throw new Error(
          `durable conversation ${input.conversationKey} belongs to another person — a dispatch as ${input.llmUserId} cannot continue it`,
        )
      }
      if (existing.task !== input.task) await index.setTask(existing.id, input.task)
      const conversation = await harness.conversation(
        asConversationId(existing.piConversationId),
        BACKGROUND_CONTEXT,
      )
      if (!conversation) {
        throw new Error(
          `durable conversation ${existing.piConversationId} (key ${input.conversationKey}) is indexed but missing from storage at ${stateDir} — the agent state directory was replaced without resetting the conversation index`,
        )
      }
      // The engine's prompt and the chat slot were written at creation and stay (the brain's
      // conversations are reconfigured with their tools only, as always). A run that brings
      // its own prompt (assembled per turn) or a pool model writes both on every turn, so a
      // changed lens or model takes effect on the next turn.
      const ownConfig = input.instructions.source === 'run' || input.model.kind === 'pool'
      await conversation.configure(
        {
          tools: registrations,
          ...(ownConfig ? { model } : {}),
          ...(input.instructions.source === 'run' ? { instructions: input.instructions.text } : {}),
        },
        BACKGROUND_CONTEXT,
      )
      return engineConversation(conversation, existing.id, input.tools)
    }

    const { conversation, row } = await createIndexedConversation({
      conversationKey: input.conversationKey,
      agentId: input.agentId,
      llmUserId: input.llmUserId,
      task: input.task,
      instructions: input.instructions.text,
      model,
      registrations,
    })
    return engineConversation(conversation, row.id, input.tools)
  }

  /** The pi-ai model a conversation runs on: the gateway's chat-slot model, or a named one (the gateway checks it on every call). */
  function modelRef(choice: DurableModelChoice): { provider: string; modelId: string } {
    if (choice.kind === 'chat-slot') return { provider: GATEWAY_PROVIDER_ID, modelId: GATEWAY_MODEL_ID }
    return { provider: GATEWAY_PROVIDER_ID, modelId: choice.modelId }
  }

  /**
   * Create an ownerless conversation and record its index row. The provider
   * session id is THE crash-safe attribution key (D7): read it from the
   * conversation view and record the index row BEFORE the first submit, so
   * even a crash right after submit bills correctly.
   */
  async function createIndexedConversation(input: {
    conversationKey: string
    agentId: string
    llmUserId: string
    task: AiTaskId
    instructions: string
    model: { provider: string; modelId: string }
    registrations: ToolRegistration[]
    background?: { personId: string; tools: DurableToolSurfaceEntry[] }
  }) {
    const conversation = await harness.createConversation(
      {
        ownership: { kind: 'ownerless' },
        agent: {
          model: input.model,
          instructions: input.instructions,
          tools: input.registrations,
        },
      },
      BACKGROUND_CONTEXT,
    )
    const view = await conversation.viewState(BACKGROUND_CONTEXT)
    const providerDoc = view.value.docs['pi.provider'] as { sessionId?: unknown } | undefined
    const providerSessionId =
      providerDoc && typeof providerDoc.sessionId === 'string' ? providerDoc.sessionId : undefined
    if (!providerSessionId) {
      throw new Error(
        `freshly created durable conversation ${String(conversation.id)} has no pi.provider sessionId`,
      )
    }
    const row = await index.recordConversation({
      conversationKey: input.conversationKey,
      agentId: input.agentId,
      llmUserId: input.llmUserId,
      task: input.task,
      piConversationId: String(conversation.id),
      providerSessionId,
      ...(input.background
        ? { runPrincipalId: input.background.personId, runTools: input.background.tools }
        : {}),
    })
    return { conversation, row }
  }

  function trackBackgroundRun(piConversationId: string, run: { personId: string; agentId: string; tools: DurableToolSurfaceEntry[] }) {
    backgroundRuns.set(piConversationId, {
      personId: run.personId,
      agentId: run.agentId,
      tools: new Set(run.tools.map((t) => t.name)),
      trace: freshTrace(),
    })
  }

  /**
   * Start a background run (plan/phase-software-factory.md §3.1): an ownerless
   * conversation recorded with its run principal + tool surface, its prompt
   * durably admitted. Nobody awaits it — the harness drives it to settle, and
   * a reopened harness resumes it (its tools still run as the recorded principal).
   */
  async function startBackgroundRun(input: BackgroundRunInput): Promise<BackgroundRunHandle> {
    if (await index.resolveByConversationKey(input.conversationKey)) {
      throw new Error(
        `background run key ${input.conversationKey} is already indexed — a background run is started once; pick a new key`,
      )
    }
    const registrations = installToolBridge(input.tools)
    const { conversation, row } = await createIndexedConversation({
      conversationKey: input.conversationKey,
      agentId: input.agentId,
      // The person the run acts as pays for it (CB3: the run's one identity).
      llmUserId: input.personId,
      task: input.task,
      instructions: input.instructions,
      model: modelRef({ kind: 'chat-slot' }),
      registrations,
      background: { personId: input.personId, tools: input.tools },
    })
    if (row.piConversationId !== String(conversation.id)) {
      throw new Error(
        `background run key ${input.conversationKey} was recorded concurrently for another conversation (${row.piConversationId})`,
      )
    }
    trackBackgroundRun(row.piConversationId, input)
    const submission = await conversation.submit({ type: 'input', content: input.prompt }, BACKGROUND_CONTEXT)
    void submission
      .wait(BACKGROUND_CONTEXT)
      .then((settled) => (settled.status === 'unanswered' ? recordTurnFailure(conversation, settled) : undefined))
      .catch((err: unknown) => {
        report(new Error(`could not record the outcome of background run ${row.conversationKey}`, { cause: err }))
      })
    return {
      conversationId: row.piConversationId,
      conversationKey: row.conversationKey,
      submissionId: String(submission.id),
    }
  }

  async function settledTurn(conversationId: ConversationId, settled: SettledSubmissionRecord): Promise<SettledDurableTurn> {
    if (settled.status === 'unanswered') {
      return { status: 'unanswered', reason: settled.reason, detail: settled.detail }
    }
    if (settled.type !== 'input') {
      throw new DurableRunError(`submission settled in an unexpected state: ${settled.status}/${settled.type}`)
    }
    const conversation = await harness.conversation(conversationId, BACKGROUND_CONTEXT)
    if (!conversation) throw new Error(`durable conversation ${String(conversationId)} vanished from storage`)
    return { status: 'done', ...(await answerOf(conversation, settled.answer)) }
  }

  async function waitForSubmission(submissionId: string): Promise<SettledDurableTurn> {
    const submission = await harness.submission(Number(submissionId) as never, BACKGROUND_CONTEXT)
    if (!submission) throw new Error(`unknown durable submission ${submissionId}`)
    const settled = await submission.wait(BACKGROUND_CONTEXT)
    return settledTurn(settled.conversationId, settled)
  }

  /**
   * A turn that settled unanswered leaves a display-only entry, so run feeds
   * show the failure (also when opened after the fact) — pi-durable keeps
   * no settled-submission record in its event snapshot.
   */
  async function recordTurnFailure(
    conversation: Conversation,
    settled: { reason: string; detail?: unknown },
  ): Promise<void> {
    const detail =
      settled.detail === undefined
        ? undefined
        : typeof settled.detail === 'string'
          ? settled.detail
          : JSON.stringify(settled.detail)
    const data: TurnFailedEntryData = { reason: settled.reason, ...(detail === undefined ? {} : { detail }) }
    await conversation.submit({ type: 'write', entry: { kind: TURN_FAILED_ENTRY_KIND, data } }, BACKGROUND_CONTEXT)
  }

  function report(error: unknown): void {
    ;(deps.onReport ?? ((e: unknown) => console.error('[durable] report:', e)))(error)
  }

  /** Per pi conversation: the tail of its turn queue (one turn at a time). */
  const turnQueues = new Map<string, Promise<void>>()
  /**
   * Per pi conversation: the turn running now (queued turns excluded) — what a steering input
   * joins, and the record its settle is compared against to know whether it joined.
   */
  const runningTurns = new Map<string, Promise<SettledSubmissionRecord | undefined>>()
  /**
   * Per pi conversation: how many turns (a running turn plus the steering inputs sent into it) still
   * wait on the run. The tool bridge and trace stay in place until the last of them settles: a
   * steering input that lands at the run's final boundary starts a run of its own after the turn
   * it was sent into ended.
   */
  const bridgeHolds = new Map<string, number>()

  function holdBridge(key: string, tools: DurableBridgeToolSpec[], trace: CapturedTrace): () => void {
    const holds = bridgeHolds.get(key) ?? 0
    bridgeHolds.set(key, holds + 1)
    if (holds === 0) {
      activeBridges.set(key, new Map(tools.map((t) => [t.name, t])))
      turnTraces.set(key, trace)
      lastTurnCause.set(key, trace.groupId)
    }
    let released = false
    return () => {
      if (released) throw new Error(`tool bridge hold of durable conversation ${key} released twice`)
      released = true
      const left = (bridgeHolds.get(key) ?? 0) - 1
      if (left > 0) {
        bridgeHolds.set(key, left)
        return
      }
      bridgeHolds.delete(key)
      activeBridges.delete(key)
      turnTraces.delete(key)
    }
  }

  function engineConversation(
    conversation: Conversation,
    indexRowId: number,
    tools: DurableBridgeToolSpec[],
  ): DurableEngineConversation {
    const key = String(conversation.id)

    async function runTurn(
      content: string,
      input: { ownerText?: string; turnId?: string },
      steering?: Promise<SettledSubmissionRecord | undefined>,
    ): Promise<SettledDurableTurn> {
      // The reply's trace: runTurn is reached from the dispatch inside it (AgentRuntime.dispatch →
      // engine.run → submitAndSettle). A turn dispatched outside any trace still groups its own
      // calls under one fresh trace.
      const trace = captureTrace() ?? freshTrace()
      const releaseBridge = holdBridge(key, tools, trace)
      let settled: SettledSubmissionRecord
      let settledOwn!: (record: SettledSubmissionRecord | undefined) => void
      if (steering === undefined) {
        runningTurns.set(key, new Promise((resolve) => (settledOwn = resolve)))
      }
      try {
        // A tagged turn always carries its entry (the owner's words default to
        // the whole input), so edit-and-resend can find every input of it.
        const ownerText = input.ownerText ?? (input.turnId !== undefined ? content : undefined)
        const data: OwnerInputEntryData | undefined =
          ownerText === undefined
            ? undefined
            : { ownerText, ...(input.turnId !== undefined ? { turnId: input.turnId } : {}) }
        const ownerEntry = data === undefined ? {} : { entry: { kind: OWNER_INPUT_ENTRY_KIND, data } }
        // A steering input goes into the running run at its next step boundary (pi-durable inbox).
        const busy = steering === undefined ? {} : { whenBusy: 'steer' as const }
        const submission = await conversation.submit(
          { type: 'input', content, ...busy, ...ownerEntry },
          BACKGROUND_CONTEXT,
        )
        settled = await submission.wait(BACKGROUND_CONTEXT)
      } finally {
        releaseBridge()
        if (steering === undefined) {
          settledOwn(settled!)
          runningTurns.delete(key)
        }
      }
      await index.touch(indexRowId)
      if (steering !== undefined && settled.status === 'done') {
        // Joined: the run it was steered into answered with the same entry (one reply for both).
        const ran = await steering
        if (ran?.status === 'done' && ran.answer !== undefined && String(ran.answer) === String(settled.answer)) {
          return { status: 'joined' }
        }
      }
      if (settled.status === 'unanswered') {
        await recordTurnFailure(conversation, settled)
        return { status: 'unanswered', reason: settled.reason, detail: settled.detail }
      }
      if (settled.status !== 'done' || settled.type !== 'input') {
        throw new DurableRunError(`submission settled in an unexpected state: ${settled.status}/${settled.type}`)
      }
      const answer = await answerOf(conversation, settled.answer)
      nameAfterExchange(input.ownerText ?? content, answer.reply, trace.groupId)
      return { status: 'done', ...answer }
    }

    /**
     * Wish 7cab338c: a chat with no name yet is named from this exchange (not awaited). Its cost
     * belongs to the reply that triggered it: run under that turn's trace, open until it settles.
     */
    function nameAfterExchange(person: string, reply: string, cause: string): void {
      void trackTraceWork(cause, async () => {
        const row = await index.resolveByPiConversationId(key)
        if (!row || row.runPrincipalId !== null) return
        if (row.userTitle !== null || row.aiTitle !== null) return
        await deps.onChatExchange({ row, person, reply })
      }).catch((err: unknown) => {
        report(new Error(`could not name durable conversation ${key}`, { cause: err }))
      })
    }

    /**
     * One turn at a time per conversation: work that arrives while a turn is
     * in flight (e.g. the owner typing during the onboarding greeting) waits
     * for it, then runs — never a conversation_busy error.
     */
    async function inTurnQueue<T>(work: () => Promise<T>): Promise<T> {
      const previous = turnQueues.get(key)
      let release!: () => void
      const mine = new Promise<void>((resolve) => (release = resolve))
      const tail = (previous ?? Promise.resolve()).then(() => mine)
      turnQueues.set(key, tail)
      await previous
      try {
        return await work()
      } finally {
        release()
        if (turnQueues.get(key) === tail) turnQueues.delete(key)
      }
    }

    /**
     * Omit turn `turnId` — from its first tagged input to the tail — from the
     * model context: one marker entry whose context edits omit every entry
     * that still contributes model messages. Storage keeps them all.
     */
    async function omitTurn(turnId: string, replacementTurnId: string): Promise<void> {
      const view = await conversation.context(BACKGROUND_CONTEXT)
      const start = view.entries.findIndex((entry) => {
        if (entry.kind !== OWNER_INPUT_ENTRY_KIND) return false
        const data = entry.data as OwnerInputEntryData | undefined
        return data?.turnId === turnId
      })
      if (start < 0) {
        throw new KernelError(
          'turn_not_editable',
          `turn ${turnId} is not in the model context of durable conversation ${key}: it was sent before turns were tagged, was compacted away, or never existed`,
        )
      }
      const edits = view.entries
        .slice(start)
        .filter((_entry, i) => (view.contributions[start + i]?.length ?? 0) > 0)
        .map((entry) => ({ target: entry.id, action: 'omit' as const }))
      const data: TurnSupersededEntryData = { turnId, replacementTurnId }
      const placed = await conversation.submit(
        { type: 'write', entry: { kind: TURN_SUPERSEDED_ENTRY_KIND, data, edits } },
        BACKGROUND_CONTEXT,
      )
      const settled = await placed.wait(BACKGROUND_CONTEXT)
      if (settled.status !== 'done') {
        throw new Error(`the edit marker of turn ${turnId} was not placed in durable conversation ${key}: ${settled.status}`)
      }
    }

    return {
      id: key,
      submitAndSettle: (content, input = {}) => {
        const { steer, ...turn } = input
        // Steering (wish: steer the chat while it works): sent into the turn running now, not
        // queued behind it. With no turn running there is nothing to steer — an ordinary turn.
        const running = steer === true ? runningTurns.get(key) : undefined
        if (running !== undefined) return runTurn(content, turn, running)
        return inTurnQueue(() => runTurn(content, turn))
      },
      supersedeTurn: async (turnId, replacementTurnId) => {
        // The person pressed Stop: their browser stopped listening, the durable
        // run did not. Abort it first (it settles unanswered), so the turn's
        // tail is final before the edit marker goes in after it.
        await conversation.abort(BACKGROUND_CONTEXT)
        await inTurnQueue(() => omitTurn(turnId, replacementTurnId))
      },
    }
  }

  // Background runs survive restarts: re-register each recorded run's tool
  // surface and principal routing BEFORE resuming, so a resumed tool call
  // executes as its recorded principal instead of reporting not_run.
  for (const row of await index.listConversations()) {
    if (row.runPrincipalId === null) continue
    if (!row.runTools) {
      throw new Error(
        `background run ${row.conversationKey} has run principal ${row.runPrincipalId} but no recorded tool surface`,
      )
    }
    installToolBridge(row.runTools)
    trackBackgroundRun(row.piConversationId, {
      personId: row.runPrincipalId,
      agentId: row.agentId,
      tools: row.runTools,
    })
  }

  // D9: input submissions still unsettled at open belonged to requests that
  // died with the previous process. Watch each; a CHAT turn that settles done
  // is handed to the chat mirror (nobody else will write its bubble).
  const inspection = await harness.inspect(BACKGROUND_CONTEXT)
  // A resumed CHAT turn has no live request: its tool calls must resolve to the
  // bridge (which reports not_run with the restart explanation), not to
  // pi-durable's tool_unavailable. The fresh registry knows none of the tool
  // names the conversation was configured with, so register them first.
  const interruptedChatTools = new Set<string>()
  for (const pending of inspection.submissions) {
    if (pending.type !== 'input') continue
    const row = await index.resolveByPiConversationId(String(pending.conversationId))
    if (!row || row.runPrincipalId !== null) continue
    for (const name of await configuredToolNames(pending.conversationId)) {
      if (!knownTools.has(name)) interruptedChatTools.add(name)
    }
  }
  if (interruptedChatTools.size > 0) {
    installToolBridge(
      [...interruptedChatTools].map((name) => ({
        name,
        description: `${name} (interrupted by a server restart; resend the request to run it)`,
        parametersJsonSchema: { type: 'object' },
      })),
    )
    for (const name of interruptedChatTools) placeholderTools.add(name)
  }
  for (const pending of inspection.submissions) {
    if (pending.type !== 'input') continue
    // A turn resumed after a restart: the reply it belonged to died with the old process, so its
    // remaining model calls run under a fresh trace of their own (never another conversation's).
    // Background runs keep their run trace (conversationTrace looks those up first).
    const resumedKey = String(pending.conversationId)
    const resumedTrace = freshTrace()
    turnTraces.set(resumedKey, resumedTrace)
    lastTurnCause.set(resumedKey, resumedTrace.groupId)
    void mirrorWhenSettled(pending.conversationId, String(pending.id))
      .catch((err: unknown) => {
        report(new Error(`could not mirror resumed submission ${String(pending.id)}`, { cause: err }))
      })
      .finally(() => {
        if (turnTraces.get(resumedKey) === resumedTrace) turnTraces.delete(resumedKey)
      })
  }

  /** The tool names a conversation is configured with (pi.agent), registered or not. */
  async function configuredToolNames(conversationId: ConversationId): Promise<string[]> {
    const conversation = await harness.conversation(conversationId, BACKGROUND_CONTEXT)
    if (!conversation) return []
    const view = await conversation.viewState(BACKGROUND_CONTEXT)
    const agentDoc = view.value.docs['pi.agent'] as { tools?: unknown } | undefined
    const tools = agentDoc?.tools
    return Array.isArray(tools) ? tools.filter((t): t is string => typeof t === 'string') : []
  }

  async function mirrorWhenSettled(conversationId: ConversationId, submissionId: string): Promise<void> {
    const row = await index.resolveByPiConversationId(String(conversationId))
    if (!row) {
      throw new Error(`resumed durable conversation ${String(conversationId)} has no conversation index row`)
    }
    const submission = await harness.submission(Number(submissionId) as never, BACKGROUND_CONTEXT)
    if (!submission) throw new Error(`resumed submission ${submissionId} vanished from storage`)
    const settled = await submission.wait(BACKGROUND_CONTEXT)
    if (settled.status === 'unanswered') {
      const conversation = await harness.conversation(conversationId, BACKGROUND_CONTEXT)
      if (conversation) await recordTurnFailure(conversation, settled)
      return
    }
    if (row.runPrincipalId !== null) return // background runs have no chat bubble
    if (settled.status !== 'done' || settled.type !== 'input') return // nothing answered to mirror
    const turn = await settledTurn(conversationId, settled)
    if (turn.status !== 'done') return
    await index.touch(row.id)
    await deps.mirrorResumedChatTurn({
      conversationKey: row.conversationKey,
      agentId: row.agentId,
      llmUserId: row.llmUserId,
      piConversationId: row.piConversationId,
      answerKey: `${row.piConversationId}:${String(settled.answer)}`,
      reply: turn.reply,
    })
  }

  async function compact(piConversationId: string, instructions?: string): Promise<CompactOutcome> {
    const conversation = await harness.conversation(asConversationId(piConversationId), BACKGROUND_CONTEXT)
    if (!conversation) throw new Error(`durable conversation ${piConversationId} is missing from storage`)
    // The compaction's cost belongs to whoever asked: the reply whose tool called this, else (the
    // Compact button, the API) a fresh trace of its own. The summary itself is written inside
    // pi-durable's task loop, which looks the cause up here (compactionCause).
    const cause = getCurrentTraceGroupId() ?? freshTrace().groupId
    manualCompactionCause.set(piConversationId, cause)
    let settled
    try {
      const taskId = await conversation.compact(instructions, BACKGROUND_CONTEXT)
      settled = await harness.waitForTask(taskId, BACKGROUND_CONTEXT)
    } finally {
      if (manualCompactionCause.get(piConversationId) === cause) manualCompactionCause.delete(piConversationId)
    }
    const outcome = settled.state.outcome
    if (outcome.status !== 'completed') {
      throw new Error(`the compaction of durable conversation ${piConversationId} did not complete: ${outcome.status}`, {
        cause: outcome,
      })
    }
    // A written summary is placed at once when the conversation is idle, else at the next turn
    // boundary. Not awaited: the agent itself may call this mid-turn, and that boundary comes
    // only after its call returns.
    return outcome.result.submissionId !== undefined || outcome.result.entryId !== undefined
      ? 'compacted'
      : 'nothing_to_compact'
  }

  harness.resume()

  return {
    harness,
    index,
    stateDir,
    events: (conversationId: number) =>
      watchEvents(harness, asConversationId(conversationId), BACKGROUND_CONTEXT),
    engineHarness: { conversation, startBackgroundRun },
    waitForSubmission,
    compact,
  }
}

/**
 * globalThis guard (boot.ts recapTickHost pattern): ONE harness per process
 * lifetime, reused across HMR recompositions, never closed on recompose —
 * releasing the SQLite lock would race the next composition.
 */
const durableHost = globalThis as {
  __eeDurableHarness?: Promise<DurableHarnessBox>
  __eeDurableLock?: AgentStateLock
}

/**
 * Process exit (SIGTERM): hand the agent state over at once — release the
 * lock so the next owner opens without waiting. Storage is not closed: what
 * is in flight resumes on reopen (D3), exactly like after a crash.
 */
export function releaseDurableHarnessLockForExit(): void {
  const lock = durableHost.__eeDurableLock
  if (lock) releaseAgentStateLock(lock)
}

export function getDurableHarness(deps: DurableHarnessDeps): Promise<DurableHarnessBox> {
  durableHost.__eeDurableHarness ??= openDurableHarness(deps).catch((err: unknown) => {
    // A failed open must not stick: the next call re-attempts a fresh open.
    durableHost.__eeDurableHarness = undefined
    throw err
  })
  return durableHost.__eeDurableHarness
}

/**
 * The harness boot opened, for readers that must never open it themselves
 * (the D8 run view): opening needs the engine's full deps (runAsPrincipal,
 * the chat mirror), which only the composition root has. Not opened yet ⇒
 * fail loud instead of opening a second, under-wired singleton.
 */
export function openedDurableHarness(): Promise<DurableHarnessBox> {
  const opened = durableHost.__eeDurableHarness
  if (!opened) {
    throw new Error('the durable agent harness is not open yet (boot opens it); retry once the server has booted')
  }
  return opened
}

/** Test/ops reset of the process singleton (the opener itself is never cached). */
export function resetDurableHarnessSingletonForTests(): void {
  delete durableHost.__eeDurableHarness
  delete durableHost.__eeDurableLock
}
