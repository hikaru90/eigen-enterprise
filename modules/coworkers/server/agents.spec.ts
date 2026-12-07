import type { CoworkerView } from './service'
import { describe, expect, it } from 'vitest'
import { coworkerAgentConfig } from './agents'
import { COWORKER_DIRECT_TOOLS } from './direct-tools'

/**
 * A co-worker as a runtime agent: progressive disclosure — it is handed a small pinned core
 * directly (COWORKER_DIRECT_TOOLS) and reaches every other tool through the runtime's `ee`
 * meta tool (src/cli/brain-tool.spec.ts: co-workers get it too).
 */
describe('coworkerAgentConfig — the pinned direct tools', () => {
  const view = { id: 'cw-1', agentId: 'coworker-cw-1', name: 'Marketing', title: 'Marketing Manager', modelId: 'mistralai/mistral-large-4-0', dailyCapUsd: 5 } as CoworkerView
  const prompts = { get: () => 'prompt' } as never

  it('pins exactly COWORKER_DIRECT_TOOLS, a small, distinct list, on every AI source', () => {
    for (const source of ['eigeninference', 'byok'] as const) {
      expect(coworkerAgentConfig(view, prompts, source).directTools).toEqual(COWORKER_DIRECT_TOOLS)
    }
    expect(new Set(COWORKER_DIRECT_TOOLS).size).toBe(COWORKER_DIRECT_TOOLS.length)
    expect(COWORKER_DIRECT_TOOLS.length).toBeLessThanOrEqual(25)
  })

  it('pins the tools its prompts tell it to use (tasks.complete), never the ones it must not call itself', () => {
    expect(COWORKER_DIRECT_TOOLS).toEqual(expect.arrayContaining(['tasks.complete', 'messages.read', 'messages.thread']))
    // The turn posts its answer for it: posting or commenting itself is not on its direct surface.
    expect(COWORKER_DIRECT_TOOLS).not.toContain('messages.post')
    expect(COWORKER_DIRECT_TOOLS).not.toContain('tasks.comment')
  })
})
