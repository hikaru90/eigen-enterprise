import { readFileSync } from 'node:fs'
import type { ModuleAgentRuntime, ModuleAgentRuntimeService, OfficialModuleContext } from 'eigen-sdk/official'
import { officialTestContext } from 'eigen-sdk/official/test-kernel'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { startCoworkerTurns, handle } = vi.hoisted(() => {
  const handle = { stop: vi.fn() }
  return { handle, startCoworkerTurns: vi.fn(async () => handle) }
})
vi.mock('./server/live-turns', () => ({ startCoworkerTurns }))

const { default: official } = await import('./official')
const release = JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8')) as { ports: string[] }

/** A context with the agent runtime (boot provides the runtime later: `provide`) and a background tick slot. */
function context() {
  let provide!: (r: ModuleAgentRuntime) => void
  const runtime = new Promise<ModuleAgentRuntime>((resolve) => (provide = resolve))
  const ticks: Array<() => Promise<unknown>> = []
  const unshutdown = vi.fn()
  const agentRuntime = {
    runtime: () => runtime,
    onShutdown: vi.fn(() => unshutdown),
  } as unknown as ModuleAgentRuntimeService
  const background = {
    provideTick: (tick: () => Promise<unknown>) => {
      ticks.push(tick)
      return () => ticks.splice(ticks.indexOf(tick), 1)
    },
  }
  const registry = { execute: vi.fn() }
  const ctx = {
    ...officialTestContext({ moduleId: 'coworkers', registry: registry.execute }),
    registry,
    agentRuntime,
    hub: { background },
  } as unknown as OfficialModuleContext
  return { ctx, provide, ticks, registry, agentRuntime, unshutdown }
}

afterEach(() => {
  official.stop()
  vi.clearAllMocks()
})

describe('AI co-workers as an official module', () => {
  it('provides exactly the ports release.json names', () => {
    expect(Object.keys(official.ports()).sort()).toEqual([...release.ports].sort())
  })

  it('start() provides the rhythms’ tick and starts the turns once boot has provided the agent runtime; stop() takes both back', async () => {
    const { ctx, provide, ticks, registry, agentRuntime, unshutdown } = context()
    official.start(ctx)
    expect(ticks).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 5))
    expect(startCoworkerTurns).not.toHaveBeenCalled()
    const runtime = { loadAgents: vi.fn(), dispatchAsAgent: vi.fn() }
    provide(runtime as never)
    await vi.waitFor(() => expect(startCoworkerTurns).toHaveBeenCalledWith({ registry, runtime, agent: agentRuntime }))
    await vi.waitFor(() => expect(agentRuntime.onShutdown).toHaveBeenCalledWith('AI co-worker turns', handle.stop))
    official.stop()
    expect(handle.stop).toHaveBeenCalled()
    expect(unshutdown).toHaveBeenCalled()
    expect(ticks).toHaveLength(0)
  })
})
