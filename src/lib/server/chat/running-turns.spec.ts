import { describe, expect, it } from 'vitest'
import { isTurnRunning, markTurnRunning } from './running-turns'

describe('running chat turns', () => {
  it('a session runs between mark and release', () => {
    expect(isTurnRunning('s-1')).toBe(false)
    const release = markTurnRunning('s-1')
    expect(isTurnRunning('s-1')).toBe(true)
    release()
    expect(isTurnRunning('s-1')).toBe(false)
  })

  it('overlapping turns of one session: it runs until the last ends', () => {
    const a = markTurnRunning('s-2')
    const b = markTurnRunning('s-2')
    a()
    expect(isTurnRunning('s-2')).toBe(true)
    b()
    expect(isTurnRunning('s-2')).toBe(false)
  })

  it('a double release is an error, not a silent miscount', () => {
    const release = markTurnRunning('s-3')
    release()
    expect(() => release()).toThrow(/released twice/)
  })
})
