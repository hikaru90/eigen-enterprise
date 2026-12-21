import { describe, expect, it } from 'vitest'
import { drawerFollow, peekOffset, sideMove, type SidePanels } from './side-swipe'

describe('peekOffset', () => {
  const phone: SidePanels = { leftShown: false, leftOverlays: true, rightShown: false, hasRight: true }
  const desktop: SidePanels = { leftShown: true, leftOverlays: false, rightShown: false, hasRight: true }

  it('returns 0 for zero movement or directions that have no valid sideMove', () => {
    expect(peekOffset(0, phone)).toBe(0)
    expect(peekOffset(40, desktop)).toBe(0)
    expect(peekOffset(-40, { ...desktop, hasRight: false })).toBe(0)
    expect(peekOffset(40, { ...phone, leftShown: true })).toBe(0)
    expect(peekOffset(-40, { ...desktop, rightShown: true })).toBe(0)
  })

  it('returns a smooth bounded signed offset for valid directions', () => {
    const rightSmall = peekOffset(20, phone, 48)
    const rightMid = peekOffset(60, phone, 48)
    const rightLarge = peekOffset(200, phone, 48)
    const rightHuge = peekOffset(10_000, phone, 48)

    expect(rightSmall).toBeGreaterThan(0)
    expect(rightSmall).toBeLessThan(rightMid)
    expect(rightMid).toBeLessThan(rightLarge)
    expect(rightLarge).toBeLessThanOrEqual(48)
    expect(rightHuge).toBeLessThanOrEqual(48)

    const leftSmall = peekOffset(-20, desktop, 48)
    const leftLarge = peekOffset(-200, desktop, 48)
    const leftHuge = peekOffset(-10_000, desktop, 48)

    expect(leftSmall).toBeLessThan(0)
    expect(leftLarge).toBeLessThan(leftSmall)
    expect(leftLarge).toBeGreaterThanOrEqual(-48)
    expect(leftHuge).toBeGreaterThanOrEqual(-48)
  })
})

describe('sideMove', () => {
  const phone: SidePanels = { leftShown: false, leftOverlays: true, rightShown: false, hasRight: true }
  const desktop: SidePanels = { leftShown: true, leftOverlays: false, rightShown: false, hasRight: true }

  it('swiping right pulls in the left side, swiping left the right side', () => {
    expect(sideMove('right', phone)).toBe('open-left')
    expect(sideMove('left', phone)).toBe('open-right')
    expect(sideMove('left', desktop)).toBe('open-right')
    expect(sideMove('right', { ...desktop, leftShown: false })).toBe('open-left')
  })

  it('a swipe toward an open side puts it away first', () => {
    expect(sideMove('right', { ...phone, rightShown: true })).toBe('close-right')
    expect(sideMove('right', { ...desktop, rightShown: true })).toBe('close-right')
    expect(sideMove('left', { ...phone, leftShown: true })).toBe('close-left')
  })

  it('the docked desktop sidebar is never swiped away, and nothing opens twice', () => {
    expect(sideMove('right', desktop)).toBeNull()
    expect(sideMove('left', { ...desktop, rightShown: true })).toBeNull()
    expect(sideMove('right', { ...phone, leftShown: true })).toBeNull()
  })

  it('with the Assistant off there is no right side to pull in', () => {
    expect(sideMove('left', { ...phone, hasRight: false })).toBeNull()
    expect(sideMove('left', { ...desktop, hasRight: false })).toBeNull()
  })
})

describe('drawerFollow (Contribute 1bb6c0e5: the phone drawer follows the finger)', () => {
  it('a closed drawer comes in with the finger, never past fully open', () => {
    expect(drawerFollow(0, 288, false)).toBe(-288)
    expect(drawerFollow(100, 288, false)).toBe(-188)
    expect(drawerFollow(288, 288, false)).toBe(0)
    expect(drawerFollow(500, 288, false)).toBe(0)
    expect(drawerFollow(-40, 288, false)).toBe(-288)
  })
  it('an open drawer goes out with the finger, never further right than open', () => {
    expect(drawerFollow(-100, 288, true)).toBe(-100)
    expect(drawerFollow(-400, 288, true)).toBe(-288)
    expect(drawerFollow(60, 288, true)).toBe(0)
  })
})
