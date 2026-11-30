import { afterEach, describe, expect, it } from 'vitest'
import { agentRuntime, clearAgentRuntime, provideAgentRuntime, type AgentRuntimeHost } from './runtime-host'

const fake = (): AgentRuntimeHost => ({ loadAgents: async () => ({}) as never, dispatchAsAgent: async () => ({}) as never })

afterEach(() => clearAgentRuntime())

describe('the agent runtime host (official modules reach the core runtime)', () => {
  it('answers with the provided runtime', async () => {
    const r = fake()
    provideAgentRuntime(r)
    await expect(agentRuntime()).resolves.toBe(r)
  })

  it('waits for boot to provide it, when asked first', async () => {
    const r = fake()
    const asked = agentRuntime()
    provideAgentRuntime(r)
    await expect(asked).resolves.toBe(r)
  })

  it('a re-composition replaces it', async () => {
    provideAgentRuntime(fake())
    const second = fake()
    provideAgentRuntime(second)
    await expect(agentRuntime()).resolves.toBe(second)
  })
})
