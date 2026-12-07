import { describe, expect, it } from 'vitest'
import { backgroundPoolMax, poolAcquireTimeoutMs, requestPoolMax, statementPoolMax } from './pool-config'

describe('pool config (env, validated: garbage throws, unset takes the documented default)', () => {
  it('DB_POOL_MAX: default 20, a positive integer, anything else throws', () => {
    expect(requestPoolMax({})).toBe(20)
    expect(requestPoolMax({ DB_POOL_MAX: ' ' })).toBe(20)
    expect(requestPoolMax({ DB_POOL_MAX: '20' })).toBe(20)
    for (const bad of ['0', '-1', '2.5', 'ten', '1e9x'])
      expect(() => requestPoolMax({ DB_POOL_MAX: bad })).toThrow(
        `DB_POOL_MAX must be a positive integer, got: ${bad}`,
      )
  })

  it('DB_BACKGROUND_POOL_MAX: default 10 (agent runs hold one across each LLM call), a positive integer, anything else throws', () => {
    expect(backgroundPoolMax({})).toBe(10)
    expect(backgroundPoolMax({ DB_BACKGROUND_POOL_MAX: '5' })).toBe(5)
    for (const bad of ['0', 'x', '1.5'])
      expect(() => backgroundPoolMax({ DB_BACKGROUND_POOL_MAX: bad })).toThrow(
        `DB_BACKGROUND_POOL_MAX must be a positive integer, got: ${bad}`,
      )
  })

  it('DB_STATEMENT_POOL_MAX: default 5, a positive integer, anything else throws', () => {
    expect(statementPoolMax({})).toBe(5)
    expect(statementPoolMax({ DB_STATEMENT_POOL_MAX: '3' })).toBe(3)
    for (const bad of ['0', 'x', '1.5'])
      expect(() => statementPoolMax({ DB_STATEMENT_POOL_MAX: bad })).toThrow(
        `DB_STATEMENT_POOL_MAX must be a positive integer, got: ${bad}`,
      )
  })

  it('DB_POOL_ACQUIRE_TIMEOUT_MS: default 10 s, a positive integer of milliseconds, anything else throws', () => {
    expect(poolAcquireTimeoutMs({})).toBe(10_000)
    expect(poolAcquireTimeoutMs({ DB_POOL_ACQUIRE_TIMEOUT_MS: '2500' })).toBe(2500)
    for (const bad of ['0', '-5', 'soon', '10s'])
      expect(() => poolAcquireTimeoutMs({ DB_POOL_ACQUIRE_TIMEOUT_MS: bad })).toThrow(
        `DB_POOL_ACQUIRE_TIMEOUT_MS must be a positive integer (milliseconds), got: ${bad}`,
      )
  })
})
