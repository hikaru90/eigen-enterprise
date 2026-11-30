import type { AgentRuntime } from '$lib/kernel/agent-runtime'

/**
 * The process's agent runtime, which stays core (the durable engine, the brain), handed to the
 * official modules that run agents in it — the AI co-workers load themselves into it and dispatch
 * their turns through it (plan/phase-module-releases.md §10 step 5, like module-ticks.ts: the core
 * keeps the registry, a module reads it). Boot provides it once the orchestrator is composed, which
 * may be after the modules' start(); `agentRuntime()` waits for it.
 *
 * Not a port: a port answers to its provider's activation, and the agent's own tools module
 * (orchestrator) keeps its own switch; the runtime is there whenever the app runs.
 */
export type AgentRuntimeHost = Pick<AgentRuntime, 'loadAgents' | 'dispatchAsAgent'>

type Held = { runtime: AgentRuntimeHost | null; waiting: Array<(r: AgentRuntimeHost) => void> }

const host = globalThis as { __eeAgentRuntimeHost?: Held }
const held = (): Held => (host.__eeAgentRuntimeHost ??= { runtime: null, waiting: [] })

/** Boot: this process's runtime (a re-composition replaces it). */
export function provideAgentRuntime(runtime: AgentRuntimeHost): void {
  const h = held()
  h.runtime = runtime
  for (const resolve of h.waiting.splice(0)) resolve(runtime)
}

/** The runtime, once boot has provided it. */
export function agentRuntime(): Promise<AgentRuntimeHost> {
  const h = held()
  if (h.runtime) return Promise.resolve(h.runtime)
  return new Promise((resolve) => h.waiting.push(resolve))
}

/** Test seam: forget the runtime and the waiters. */
export function clearAgentRuntime(): void {
  host.__eeAgentRuntimeHost = undefined
}
