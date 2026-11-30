import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { moduleTick } from '$lib/server/job-queue/module-ticks'

const { startCoworkerTurns, handle } = vi.hoisted(() => {
  const handle = { stop: vi.fn() }
  return { handle, startCoworkerTurns: vi.fn(async () => handle) }
})
vi.mock('./server/live-turns', () => ({ startCoworkerTurns }))

const { default: official } = await import('./official')
const { clearAgentRuntime, provideAgentRuntime } = await import('$lib/server/agent/runtime-host')
const release = JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8')) as { ports: string[] }

afterEach(() => {
  official.stop()
  clearAgentRuntime()
  vi.clearAllMocks()
})

describe('AI co-workers as an official module', () => {
  it('provides exactly the ports release.json names', () => {
    expect(Object.keys(official.ports()).sort()).toEqual([...release.ports].sort())
  })

  it('start() provides the rhythms’ tick and starts the turns once boot has provided the agent runtime; stop() takes both back', async () => {
    const registry = { execute: vi.fn() }
    official.start({ registry })
    expect(moduleTick('coworkers')).not.toBeNull()
    await new Promise((r) => setTimeout(r, 5))
    expect(startCoworkerTurns).not.toHaveBeenCalled()
    const runtime = { loadAgents: vi.fn(), dispatchAsAgent: vi.fn() }
    provideAgentRuntime(runtime as never)
    await vi.waitFor(() => expect(startCoworkerTurns).toHaveBeenCalledWith({ registry, runtime }))
    official.stop()
    expect(handle.stop).toHaveBeenCalled()
    expect(moduleTick('coworkers')).toBeNull()
  })
})
