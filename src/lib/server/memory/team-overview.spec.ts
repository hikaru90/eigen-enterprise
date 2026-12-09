import { describe, expect, it } from 'vitest'
import { bucketPerDay, rankTeam, topProjectsOf, windowDays, windowStart } from './team-overview'

const now = new Date('2026-12-09T15:00:00Z')

describe('team overview window', () => {
  it('has `days` UTC days ending today, oldest first, starting at midnight UTC', () => {
    expect(windowDays(now, 3)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
    expect(windowDays(now, 7)).toHaveLength(7)
    expect(windowStart(now, 3).toISOString()).toBe('2026-12-07T00:00:00.000Z')
  })
  it('buckets counts per day, summing rows of the same day and ignoring days outside the window', () => {
    const keys = windowDays(now, 3)
    expect(
      bucketPerDay(keys, [
        { day: '2026-12-07', closed: 2 },
        { day: '2026-12-09', closed: 1 },
        { day: '2026-12-09', closed: 3 },
        { day: '2026-12-01', closed: 9 },
      ]),
    ).toEqual([2, 0, 4])
  })
})

describe('rankTeam', () => {
  it('most closed first; ties by most recent closure (none last), then name', () => {
    const rows = [
      { name: 'Zoe', closed: 2, lastClosedAt: '2026-12-08T00:00:00Z' },
      { name: 'Ada', closed: 0, lastClosedAt: null },
      { name: 'Bot', closed: 2, lastClosedAt: '2026-12-09T00:00:00Z' },
      { name: 'Cy', closed: 5, lastClosedAt: '2026-12-01T00:00:00Z' },
      { name: 'Ab', closed: 0, lastClosedAt: null },
    ]
    expect(rankTeam(rows).map((r) => r.name)).toEqual(['Cy', 'Bot', 'Zoe', 'Ab', 'Ada'])
  })
})

describe('topProjectsOf', () => {
  it('the member’s own active projects, ranked first then by label, at most 3, with the next action title', () => {
    const p = (id: string, owner: string, status: string, focusRank: number | null, next: string | null = null) => ({
      id,
      label: id,
      owner: { id: owner },
      status,
      focusRank,
      nextAction: next ? { title: next } : null,
    })
    const out = topProjectsOf('ann', [
      p('zeta', 'ann', 'active', null),
      p('beta', 'ann', 'active', 2),
      p('alpha', 'ann', 'active', 1, 'Call Acme'),
      p('later', 'ann', 'someday', null),
      p('bens', 'ben', 'active', 1),
      p('delta', 'ann', 'active', null),
    ])
    expect(out).toEqual([
      { id: 'alpha', label: 'alpha', nextAction: 'Call Acme' },
      { id: 'beta', label: 'beta', nextAction: null },
      { id: 'delta', label: 'delta', nextAction: null },
    ])
  })
})
