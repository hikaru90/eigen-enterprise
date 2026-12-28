import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('$lib/server/dashboard/greeting-live', () => ({ liveGreetingDeps: {} }))
vi.mock('$lib/server/memory/brain-patterns/store', () => ({ liveBrainPatternsDeps: {} }))
vi.mock('$lib/server/memory/lightning/store', () => ({ liveLightningStore: () => ({}) }))
vi.mock('$lib/server/memory/user-timezone', () => ({ getUserPreferredTimezone: async () => 'UTC' }))

import { dashboardReady, greetingAtIn, type ReadyDeps } from './dashboard-ready'

const NOW = new Date('2026-12-21T23:30:00Z')
const run = vi.fn() as never
const deps = (over: Partial<ReadyDeps> = {}): ReadyDeps => ({
  now: () => NOW,
  glance: vi.fn(async () => ({ projects: [] })),
  lightning: vi.fn(async () => ({ state: 'clear' as const })),
  patterns: vi.fn(async () => null),
  greetings: vi.fn(async () => []),
  timeZone: async () => 'Europe/Berlin',
  ...over,
})

describe('dashboardReady', () => {
  afterEach(() => vi.restoreAllMocks())

  it('brings what is written; what the AI has yet to write stays null', async () => {
    await expect(dashboardReady({ id: 'u1' }, run, true, deps())).resolves.toEqual({
      glance: { projects: [] },
      lightning: { state: 'clear' },
      patterns: null,
      greetings: [],
      at: { part: 'morning', day: '2026-12-22' },
    })
  })

  it('reads nothing of the Projects tile while it is not shown', async () => {
    const d = deps()
    await expect(dashboardReady({ id: 'u1' }, run, false, d)).resolves.toMatchObject({ glance: null, lightning: null, patterns: null })
    expect(d.glance).not.toHaveBeenCalled()
    expect(d.lightning).not.toHaveBeenCalled()
    expect(d.patterns).not.toHaveBeenCalled()
  })

  it('one part failing is logged and left to its own read; the dashboard still comes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ready = await dashboardReady({ id: 'u1' }, run, true, deps({ glance: async () => Promise.reject(new Error('no graph')) }))
    expect(ready.glance).toBeNull()
    expect(ready.lightning).toEqual({ state: 'clear' })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('company projects'), 'no graph')
  })

  it('the part of the day is the person’s own', () => {
    expect(greetingAtIn(NOW, 'America/New_York')).toEqual({ part: 'evening', day: '2026-12-21' })
    expect(greetingAtIn(NOW, 'Asia/Tokyo')).toEqual({ part: 'morning', day: '2026-12-22' })
  })
})
