import { describe, expect, it } from 'vitest'
import { GROUNDING_PUSH_MIN_INTERVAL_MS } from '$lib/server/grounding/constants'
import { canSendGroundingPush } from '$lib/server/grounding/push-throttle'

describe('canSendGroundingPush', () => {
  const now = Date.parse('2026-07-22T12:00:00.000Z')

  it('allows when no prior push', () => {
    expect(canSendGroundingPush(null, now)).toBe(true)
    expect(canSendGroundingPush({ lastGroundingPushAt: null, pendingCheckIn: null }, now)).toBe(true)
  })

  it('blocks when last push was within a week', () => {
    expect(
      canSendGroundingPush(
        { lastGroundingPushAt: new Date(now - GROUNDING_PUSH_MIN_INTERVAL_MS + 1), pendingCheckIn: null },
        now,
      ),
    ).toBe(false)
  })

  it('allows when last push was at least a week ago', () => {
    expect(
      canSendGroundingPush(
        { lastGroundingPushAt: new Date(now - GROUNDING_PUSH_MIN_INTERVAL_MS), pendingCheckIn: null },
        now,
      ),
    ).toBe(true)
  })

  it('blocks while the last question is unanswered, however long ago it was sent', () => {
    const pendingCheckIn = { kind: 'grounding' as const, facetKey: 'work' as const, question: 'Where do you work?' }
    expect(canSendGroundingPush({ lastGroundingPushAt: new Date(now - 100 * 86_400_000), pendingCheckIn }, now)).toBe(false)
  })
})
