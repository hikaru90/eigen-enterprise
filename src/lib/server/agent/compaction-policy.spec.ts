import { describe, expect, it } from 'vitest'
import { chatCompactionPolicy, compactionThresholds } from './compaction-policy'

const model = { contextWindow: 128_000, maxTokens: 8_192 }

describe('chat compaction policy (wish e4b3ffab)', () => {
  it('is enabled and keeps room for two full answers', () => {
    const policy = chatCompactionPolicy(model)
    expect(policy.enabled).toBe(true)
    expect(policy.reserveTokens).toBe(16_384)
    expect(policy.keepRecentTokens).toBeGreaterThan(0)
  })

  it('summarizes in the background well before the budget, and blocks only near it', () => {
    const t = compactionThresholds(chatCompactionPolicy(model), model.contextWindow)
    expect(t.blockingAt).toBe(128_000 - 16_384)
    expect(t.backgroundAt).toBe(128_000 - 16_384 - 32_768)
    expect(t.backgroundAt).toBeLessThan(t.blockingAt)
  })

  it('keeps fewer recent tokens verbatim than the background threshold (a summary always frees room)', () => {
    const policy = chatCompactionPolicy(model)
    expect(policy.keepRecentTokens).toBeLessThan(
      compactionThresholds(policy, model.contextWindow).backgroundAt,
    )
  })

  it('fails loud for a model whose window cannot hold the reserve and the background band', () => {
    expect(() => chatCompactionPolicy({ contextWindow: 40_000, maxTokens: 8_192 })).toThrow(
      /context window/,
    )
  })
})
