import type { ModuleAgentRuntimeService } from 'eigen-sdk/official'
import { officialTestContext } from 'eigen-sdk/official/test-kernel'
import { bindCoworkersContext } from '../context'

/** A part of the host's agent-runtime service, as a spec gives it (nested services may be partial). */
export type CoworkerTestHost = { [K in keyof ModuleAgentRuntimeService]?: Partial<ModuleAgentRuntimeService[K]> | ModuleAgentRuntimeService[K] }

/**
 * Specs only: binds the module's context to the SDK test kernel with `host` as `ctx.agentRuntime`.
 * Anything the spec does not give fails loud when called (never a stand-in).
 */
export function bindCoworkerTestHost(host: CoworkerTestHost, ports: Record<string, unknown> = {}): void {
  const missing = (path: string) => () => {
    throw new Error(`coworkers spec: the host's ${path} is not given in this test`)
  }
  const deep = (value: unknown, path: string): unknown =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? new Proxy(value as Record<string, unknown>, { get: (t, k) => (typeof k === 'string' && !(k in t) ? missing(`${path}.${k}`) : t[k as string]) })
      : value
  const agentRuntime = new Proxy(host as Record<string, unknown>, {
    get: (t, k) => {
      if (typeof k !== 'string') return undefined
      if (!(k in t)) return missing(k)
      return deep(t[k], k)
    },
  }) as unknown as ModuleAgentRuntimeService
  bindCoworkersContext({ ...officialTestContext({ moduleId: 'coworkers', ports }), agentRuntime } as Parameters<typeof bindCoworkersContext>[0])
}
