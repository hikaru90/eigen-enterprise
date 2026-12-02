import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PatternsLlmInput } from './input'
import { buildBrainPatternsJudgeMessages, runBrainPatternsJudge } from './judge'

const { llm } = vi.hoisted(() => ({ llm: vi.fn() }))
vi.mock('$lib/server/llm/llm-client', () => ({ llmChatCompletion: llm }))

const input: PatternsLlmInput = {
  window: { days: 21, startDate: '2026-11-13', endDate: '2026-12-03' },
  totalThoughts: 1,
  thoughtsPerDay: [{ date: '2026-12-02', count: 1 }],
  categoryMix: [{ category: 'task', count: 1 }],
  communityActivity: [],
  threadActivity: [],
  thoughtCatalog: [{ id: 't-1', day: '2026-12-02', category: 'task', communities: [], summary: 'Ship the export' }],
}

describe('brain patterns judge', () => {
  beforeEach(() => llm.mockReset())

  it('states the JSON contract and the catalog-binding rule, and asks for no category', () => {
    const [system, user] = buildBrainPatternsJudgeMessages(input)
    expect(system.content).toContain('"insight"')
    expect(system.content).toContain('thoughtIds')
    expect(system.content).not.toContain('"kind"')
    expect(user.content).toContain('Ship the export')
  })

  it('runs through the gateway with its own cost task, as memory content, and parses the JSON', async () => {
    llm.mockResolvedValue({ choices: [{ message: { content: '{"insight":"x","patterns":[]}' } }] })
    await expect(runBrainPatternsJudge('u1', input)).resolves.toEqual({ insight: 'x', patterns: [] })
    expect(llm).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', task: 'brain.memory_patterns', contentOrigin: 'memory', responseFormat: 'json_object' }),
    )
  })

  it('fails loud on a reply without content', async () => {
    llm.mockResolvedValue({ choices: [] })
    await expect(runBrainPatternsJudge('u1', input)).rejects.toThrow('missing LLM content')
  })
})
