import { afterEach, describe, expect, it } from 'vitest'
import { agentRuntime, clearAgentRuntime, provideAgentRuntime, withdrawAgentRuntime, type AgentRuntimeHost } from './runtime-host'

const fake = (): AgentRuntimeHost => ({ limitsTools: true, loadAgents: async () => ({}) as never, dispatchAsAgent: async () => ({}) as never })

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

  it('a re-composing boot withdraws the previous runtime: a module asking meanwhile gets the new one, not the old', async () => {
    provideAgentRuntime(fake())
    withdrawAgentRuntime()
    let got: AgentRuntimeHost | null = null
    const asked = agentRuntime().then((r) => (got = r))
    await Promise.resolve()
    expect(got).toBeNull()
    const second = fake()
    provideAgentRuntime(second)
    await asked
    expect(got).toBe(second)
  })

  it('a re-composition replaces it', async () => {
    provideAgentRuntime(fake())
    const second = fake()
    provideAgentRuntime(second)
    await expect(agentRuntime()).resolves.toBe(second)
  })
})
