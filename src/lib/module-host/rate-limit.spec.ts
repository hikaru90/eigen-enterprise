import { describe, expect, it } from 'vitest'
import { FixedWindowLimiter } from './rate-limit'

describe('FixedWindowLimiter', () => {
  it('lets the limit through, then answers the seconds left in the window', () => {
    let t = 0
    const l = new FixedWindowLimiter(() => t)
    const w = { limit: 2, windowSeconds: 10 }
    expect(l.take('k', w)).toBeNull()
    expect(l.take('k', w)).toBeNull()
    t = 4_000
    expect(l.take('k', w)).toBe(6)
    t = 10_000
    expect(l.take('k', w)).toBeNull()
  })
  it('keeps keys apart', () => {
    const l = new FixedWindowLimiter(() => 0)
    const w = { limit: 1, windowSeconds: 60 }
    expect(l.take('a', w)).toBeNull()
    expect(l.take('b', w)).toBeNull()
    expect(l.take('a', w)).toBe(60)
  })
  it('fails loud on a bad limit', () => {
    const l = new FixedWindowLimiter()
    expect(() => l.take('k', { limit: 0, windowSeconds: 1 })).toThrow(/positive integer/)
    expect(() => l.take('k', { limit: 1, windowSeconds: 0 })).toThrow(/windowSeconds/)
  })
})
