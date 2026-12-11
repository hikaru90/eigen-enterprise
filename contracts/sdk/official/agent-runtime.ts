import type { OfficialModuleContext } from './module'
import type { ToolPrincipal } from './tools'

/**
 * The agent runtime for official modules (plan/phase-module-repos.md; co-workers on the SDK). The
 * runtime is core (src/lib/core-modules/orchestrator/, the durable engine, the brain); a module that
 * runs agents in it — the AI co-workers: a co-worker's turn, its rhythms and its event reactions —
 * reaches it only through `agentRuntimeOf(ctx)`. The host injects `ctx.agentRuntime`
 * (src/lib/module-host/official-sdk.ts officialSdkAgentRuntime; the types are checked against the
 * kernel's there). Every call is the core's own code path: nothing here re-implements the runtime.
 */

/** A run's principal, resolved per dispatch (kernel AgentPrincipalContext). */
export type ModuleAgentPrincipalContext = { agentId: string; sessionId: string; requestedBy?: string }

/** What a turn's own prompt is assembled from (kernel AgentTurnContext). */
export type ModuleAgentTurnContext = {
  agentId: string
  sessionId: string
  principal: ToolPrincipal
  input: string
  requestedBy?: string
}

/**
 * An agent that acts as itself (an AI co-worker): its own principal, its own daily cap on the cost
 * ledger, its own prompt per turn. The kernel's AgentConfig as far as a module declares one.
 */
export type ModuleAgentConfig = {
  id: string
  personaName: string
  description: string
  loopEngine: string
  toolScope: { modules: string[] } | 'all'
  /** The registry tools offered directly; every other tool in reach goes through `ee`. */
  directTools: readonly string[]
  memoryScope: 'personal' | 'project' | 'company'
  verificationPolicy: 'none' | 'tests-and-check'
  instructions: (turn: ModuleAgentTurnContext) => string | Promise<string>
  /** A chat model of the vetted pool; absent: the company's chat slot. */
  modelId?: string
  actsAs: {
    kind: 'self'
    principalFor(ctx: ModuleAgentPrincipalContext): ToolPrincipal | Promise<ToolPrincipal>
    dailySpendCapUsd: number
  }
  /** The AI task its model calls count under (the core's AI task catalog). */
  task: 'coworkers.turn'
  enabled: boolean
}

/** Where the runtime (re)loads a module's agents from; loadAgents keeps exactly this set registered. */
export type ModuleAgentSource = { listAgentConfigs(): Promise<ModuleAgentConfig[]> }

export type ModuleAgentDispatchOptions = {
  requestedBy?: string
  loopEngine?: string
  ownerText?: string
  turnId?: string
}

/** The process's agent runtime as a module drives it (kernel AgentRuntime: loadAgents, dispatchAsAgent). */
export type ModuleAgentRuntime = {
  loadAgents(source: ModuleAgentSource): Promise<{ registered: string[]; replaced: string[]; unregistered: string[] }>
  /** Runs one turn as the agent itself; resolves with its reply text. No stream sinks: a module's turn posts its own reply. */
  dispatchAsAgent(agentId: string, sessionId: string, input: string, sinks: undefined, options: ModuleAgentDispatchOptions): Promise<string>
}

/** Where the company's model calls go right now (the core's slot source). */
export type ModuleAiSource = 'eigeninference' | 'byok'

export type ModuleAgentRuntimeService = {
  /** The runtime, once boot has composed it (may be after the module's start(): waits for it). */
  runtime(): Promise<ModuleAgentRuntime>
  /** Resolves once every official module is loaded (other modules' ports exist from then on). */
  modulesReady(): Promise<void>
  /** Runs `stop` on the process's shutdown signal; returns the undo for the module's stop(). */
  onShutdown(label: string, stop: () => void): () => void
  /** The company's AI source (eigenInference or its own keys). */
  aiSource(): Promise<ModuleAiSource>
  /** Runs `fn` inside a cost trace: every model call in it is logged under `groupId`. */
  inTrace<T>(groupId: string, fn: () => Promise<T>): Promise<T>
  /** What one traced run cost an agent (the cost log's rows of `groupId` for `agentUserId`, read in its own session), in USD. */
  traceCostUsd(agentUserId: string, groupId: string): Promise<string>
  /** USD the cost ledger shows for `userId` since UTC midnight. */
  spentUsdToday(userId: string): Promise<number>
  /** null when `userId` may still make a model call today, else the daily-cap refusal's sentence. */
  memberCapRefusal(userId: string): Promise<string | null>
  /** Runs `fn` in `userId`'s own database session (row-level security as them; a model call is billed to them). */
  asUser<T>(userId: string, fn: () => Promise<T>): Promise<T>
}

/** What the host adds to a module's context for this service. */
export type WithAgentRuntime = { agentRuntime: ModuleAgentRuntimeService }

/** The agent runtime service of this module's context; throws when the host injected none. */
export function agentRuntimeOf(ctx: OfficialModuleContext): ModuleAgentRuntimeService {
  const service = (ctx as OfficialModuleContext & Partial<WithAgentRuntime>).agentRuntime
  if (!service) throw new Error(`module ${ctx.moduleId}: its context has no agent runtime (the core's module host injects ctx.agentRuntime)`)
  return service
}
