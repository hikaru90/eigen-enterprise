import { describe, expect, it, vi } from 'vitest'
import {
  dispatchDueFollowUps,
  followUpDueAt,
  followUpTurnInput,
  type DueFollowUp,
  type FollowUpDispatchDeps,
} from './follow-ups'

const NOW = new Date('2026-12-03T10:00:00Z')

const due = (over: Partial<DueFollowUp> = {}): DueFollowUp => ({
  id: 'f-1',
  userId: 'u-1',
  agentId: 'orchestrator',
  sessionId: 's-1',
  checkText: 'Check whether the deploy of acme-site finished and tell the person.',
  createdAt: new Date('2026-12-03T09:50:00Z'),
  ...over,
})

function deps(over: Partial<FollowUpDispatchDeps> = {}) {
  const d = {
    now: () => NOW,
    claimDue: vi.fn(async () => [due()]),
    runCheck: vi.fn(async () => 'The deploy finished — acme-site is live.'),
    writeReply: vi.fn(async () => {}),
    notify: vi.fn(async () => {}),
    chatUrl: vi.fn(async () => '/assistant/7'),
    finish: vi.fn(async () => {}),
    ...over,
  }
  return d as typeof d & FollowUpDispatchDeps
}

describe('when a follow-up is due (wish 8ec921d9)', () => {
  it('the assistant runs the check in that chat, its reply lands there, and the person is notified', async () => {
    const d = deps()
    const result = await dispatchDueFollowUps(d)
    expect(d.claimDue).toHaveBeenCalledWith(NOW)
    expect(d.runCheck).toHaveBeenCalledWith(due())
    expect(d.writeReply).toHaveBeenCalledWith(due(), 'The deploy finished — acme-site is live.')
    expect(d.notify).toHaveBeenCalledWith('u-1', {
      title: 'Your assistant followed up',
      body: 'The deploy finished — acme-site is live.',
      url: '/assistant/7',
      tag: 'follow-up-f-1',
    })
    expect(d.finish).toHaveBeenCalledWith('f-1', { status: 'delivered' })
    expect(result).toEqual({ processed: 1, delivered: 1, failed: 0 })
  })

  it('a failed check is recorded as failed with its reason — never silently dropped, never notified as done', async () => {
    const d = deps({
      runCheck: vi.fn(async () => {
        throw new Error('model unreachable')
      }),
    })
    const result = await dispatchDueFollowUps(d)
    expect(d.writeReply).not.toHaveBeenCalled()
    expect(d.notify).not.toHaveBeenCalled()
    expect(d.finish).toHaveBeenCalledWith('f-1', { status: 'failed', error: 'model unreachable' })
    expect(result).toEqual({ processed: 1, delivered: 0, failed: 1 })
  })

  it('a notification that cannot be pushed still leaves the reply in the chat (delivered)', async () => {
    const d = deps({
      notify: vi.fn(async () => {
        throw new Error('no device')
      }),
    })
    const result = await dispatchDueFollowUps(d)
    expect(d.writeReply).toHaveBeenCalled()
    expect(d.finish).toHaveBeenCalledWith('f-1', { status: 'delivered' })
    expect(result.delivered).toBe(1)
  })

  it('a long reply is cut for the notification body only', async () => {
    const long = 'x'.repeat(400)
    const d = deps({ runCheck: vi.fn(async () => long) })
    await dispatchDueFollowUps(d)
    expect(d.writeReply).toHaveBeenCalledWith(due(), long)
    const body = (d.notify.mock.calls[0] as unknown as [string, { body: string }])[1].body
    expect(body.length).toBeLessThanOrEqual(160)
    expect(body.endsWith('…')).toBe(true)
  })
})

describe('the follow-up turn input', () => {
  it('tells the brain this is its own scheduled follow-up (not the person), what to check, and how to keep going', () => {
    const input = followUpTurnInput(due())
    expect(input).toContain('not a message from the person')
    expect(input).toContain('Check whether the deploy of acme-site finished')
    expect(input).toContain('assistant.follow_up_schedule')
  })
})

describe('followUpDueAt', () => {
  it('in_minutes counts from now', () => {
    expect(followUpDueAt({ in_minutes: 15 }, NOW).toISOString()).toBe('2026-12-03T10:15:00.000Z')
  })
  it('at is taken as given, and must lie in the future', () => {
    expect(followUpDueAt({ at: '2026-12-04T08:00:00Z' }, NOW).toISOString()).toBe(
      '2026-12-04T08:00:00.000Z',
    )
    expect(() => followUpDueAt({ at: '2026-12-02T08:00:00Z' }, NOW)).toThrow(/future/)
  })
  it('needs exactly one of in_minutes / at', () => {
    expect(() => followUpDueAt({}, NOW)).toThrow(/exactly one/)
    expect(() => followUpDueAt({ in_minutes: 5, at: '2026-12-04T08:00:00Z' }, NOW)).toThrow(
      /exactly one/,
    )
  })
  it('at most 30 days ahead', () => {
    expect(() => followUpDueAt({ at: '2027-02-01T08:00:00Z' }, NOW)).toThrow(/30 days/)
  })
})
