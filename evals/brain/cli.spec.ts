import { describe, expect, it } from 'vitest'
import { orderForChat, parseBrainEvalArgs, providerEnvFor } from './cli'
import { ALL_ITEMS } from './suites'

describe('npm run eval:brain arguments', () => {
  it('defaults to the deterministic static mode', () => {
    expect(parseBrainEvalArgs([])).toEqual({ mode: 'static', provider: null, only: null, suite: 'all', arm: 'a0' })
  })

  it('chat mode needs a provider: platform (real model) or mock (the e2e mock gateway)', () => {
    expect(parseBrainEvalArgs(['--mode', 'chat', '--provider', 'platform'])).toEqual({ mode: 'chat', provider: 'platform', only: null, suite: 'all', arm: 'a0' })
    expect(() => parseBrainEvalArgs(['--mode', 'chat'])).toThrow(/--provider platform\|mock/)
    expect(() => parseBrainEvalArgs(['--provider', 'mock'])).toThrow(/only with --mode chat/)
    expect(() => parseBrainEvalArgs(['--mode', 'fast'])).toThrow(/--mode static\|chat/)
  })

  it('--only narrows to named items and refuses unknown ones', () => {
    expect(parseBrainEvalArgs(['--mode', 'chat', '--provider', 'mock', '--only', 'K01,L03']).only).toEqual(['K01', 'L03'])
    expect(() => parseBrainEvalArgs(['--only', 'K99'])).toThrow(/unknown item K99/)
  })

  it('--suite coworkers runs the co-workers suite alone (no brain chat items); other suites are refused', () => {
    expect(parseBrainEvalArgs(['--mode', 'chat', '--provider', 'platform', '--suite', 'coworkers']).suite).toBe('coworkers')
    expect(() => parseBrainEvalArgs(['--suite', 'vibes'])).toThrow(/--suite all\|coworkers/)
    expect(() => parseBrainEvalArgs(['--suite', 'coworkers', '--only', 'K01'])).toThrow(/--only names brain items/)
  })
})

describe('--arm (plan/phase-brain-wiki.md §5)', () => {
  it('names the retrieval arm: a0 (default), graph, wiki, hybrid; anything else is refused', () => {
    expect(parseBrainEvalArgs(['--arm', 'a0']).arm).toBe('a0')
    for (const arm of ['graph', 'wiki', 'hybrid'] as const) expect(parseBrainEvalArgs(['--arm', arm]).arm).toBe(arm)
    expect(() => parseBrainEvalArgs(['--arm', 'vibes'])).toThrow(/--arm a0\|graph\|wiki\|hybrid/)
  })
})

describe('chat order', () => {
  it('asks Knows and Keeps before Does, so a task’s changes never answer a question', () => {
    const order = orderForChat(ALL_ITEMS).map((i) => i.suite)
    expect(order.indexOf('does')).toBeGreaterThan(order.lastIndexOf('knows'))
    expect(order.indexOf('does')).toBeGreaterThan(order.lastIndexOf('keeps'))
    expect(order.indexOf('does')).toBeGreaterThan(order.lastIndexOf('overview'))
    expect(order).toHaveLength(ALL_ITEMS.length)
  })
})

describe('the provider', () => {
  it('platform: the PLATFORM_LLM_* of the hosted-box contract incl. the provider (Opper), all or nothing', () => {
    const env = { PLATFORM_LLM_BASE_URL: 'https://x/v1', PLATFORM_LLM_API_KEY: 'k', PLATFORM_LLM_MODEL_CHAT: 'c', PLATFORM_LLM_MODEL_EMBEDDING: 'e', PLATFORM_LLM_PROVIDER: 'opper' }
    expect(providerEnvFor('platform', env, null)).toEqual(env)
    expect(() => providerEnvFor('platform', {}, null)).toThrow(/PLATFORM_LLM_BASE_URL, PLATFORM_LLM_API_KEY, PLATFORM_LLM_MODEL_CHAT, PLATFORM_LLM_MODEL_EMBEDDING, PLATFORM_LLM_PROVIDER/)
  })

  it('mock: the mock gateway as Opper (its /v3/compat base) with the opper pool’s model ids', () => {
    expect(providerEnvFor('mock', {}, 'http://127.0.0.1:5299')).toEqual({
      PLATFORM_LLM_BASE_URL: 'http://127.0.0.1:5299/v3/compat',
      PLATFORM_LLM_API_KEY: 'mock',
      PLATFORM_LLM_MODEL_CHAT: 'mistral/deepseek-v4-1-flash-1017',
      PLATFORM_LLM_MODEL_EMBEDDING: 'ovhcloud/Qwen3-Embedding-8B',
      PLATFORM_LLM_PROVIDER: 'opper',
    })
  })
})
