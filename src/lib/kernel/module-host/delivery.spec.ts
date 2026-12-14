import { describe, expect, it } from 'vitest'
import { advancedCursor, CURSOR_ERROR_MAX, newCursor, retriedCursor } from './delivery'

const limits = { retryBaseMs: 1_000, retryMaxMs: 8_000, giveUpMs: 60_000 }
const event = { id: '00000000-0000-4000-8000-000000000001', ts: '2026-12-14T10:00:00.000Z' }
const T0 = Date.parse('2026-12-14T10:00:05.000Z')

describe('event cursor arithmetic (shared by company and official modules)', () => {
  it('a new cursor is healthy and has delivered nothing', () => {
    expect(newCursor('crm', '2026-12-14T09:00:00.000Z')).toEqual({
      moduleId: 'crm',
      startedAt: '2026-12-14T09:00:00.000Z',
      lastTs: null,
      lastId: null,
      attempts: 0,
      failingSince: null,
      nextAttemptAt: null,
      lastError: null,
      dropped: 0,
    })
  })

  it('a failure doubles the wait up to the max and keeps why it failed', () => {
    let c = newCursor('crm', '2026-12-14T09:00:00.000Z')
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      const next = retriedCursor(c, event, new Error('locked'), limits, T0)
      expect(next.dropped).toBe(false)
      c = next.cursor
      waits.push(Date.parse(c.nextAttemptAt!) - T0)
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 8_000])
    expect(c).toMatchObject({ attempts: 5, failingSince: new Date(T0).toISOString(), lastError: 'locked', lastTs: null })
  })

  it('failing for the give-up time drops the event: the cursor moves past it and counts the drop', () => {
    const failing = { ...newCursor('crm', '2026-12-14T09:00:00.000Z'), attempts: 9, failingSince: new Date(T0).toISOString(), lastError: 'locked', dropped: 2 }
    const next = retriedCursor(failing, event, new Error('still locked'), limits, T0 + limits.giveUpMs)
    expect(next.dropped).toBe(true)
    expect(next.cursor).toMatchObject({ lastTs: event.ts, lastId: event.id, attempts: 0, failingSince: null, nextAttemptAt: null, lastError: null, dropped: 3 })
  })

  it('an ack makes the cursor healthy again and keeps the drop count', () => {
    const failing = { ...newCursor('crm', '2026-12-14T09:00:00.000Z'), attempts: 2, failingSince: new Date(T0).toISOString(), nextAttemptAt: new Date(T0).toISOString(), lastError: 'x', dropped: 1 }
    expect(advancedCursor(failing, event)).toMatchObject({ lastId: event.id, attempts: 0, failingSince: null, nextAttemptAt: null, lastError: null, dropped: 1 })
  })

  it('a long error is cut to one stored line', () => {
    const next = retriedCursor(newCursor('crm', event.ts), event, new Error('x'.repeat(5_000)), limits, T0)
    expect(next.cursor.lastError!.length).toBe(CURSOR_ERROR_MAX)
  })
})
