import { afterEach, describe, expect, it, vi } from 'vitest'
import { announceOverdueTasks, type OverdueCandidate, type OverdueTaskDeps } from './overdue'

function setup(tasks: OverdueCandidate[], now: string, over: Partial<OverdueTaskDeps> = {}) {
  const claimed = new Set<string>()
  const told: string[] = []
  const deps: OverdueTaskDeps = {
    candidates: async (beforeDay) => tasks.filter((t) => t.dueOn < beforeDay && !claimed.has(`${t.id}:${t.dueOn}`)),
    zoneOf: async (id) => (id === 'la' ? 'America/Los_Angeles' : id === 'auckland' ? 'Pacific/Auckland' : 'Europe/Berlin'),
    announce: async (t) => {
      claimed.add(`${t.id}:${t.dueOn}`)
      told.push(t.id)
      return true
    },
    now: () => new Date(now),
    ...over,
  }
  return { deps, told }
}

describe('tasks.overdue: which tasks are told', () => {
  afterEach(() => vi.restoreAllMocks())

  it('tells a task whose due day is over, once; one due today or later is not', async () => {
    const { deps, told } = setup(
      [
        { id: 'late', assigneeId: 'ana', dueOn: '2026-12-29' },
        { id: 'today', assigneeId: 'ana', dueOn: '2026-12-30' },
        { id: 'later', assigneeId: 'ana', dueOn: '2027-01-02' },
      ],
      '2026-12-30T10:00:00Z',
    )
    expect(await announceOverdueTasks(deps)).toBe(1)
    expect(await announceOverdueTasks(deps)).toBe(0)
    expect(told).toEqual(['late'])
  })

  it('the day ends in the assignee’s own time zone', async () => {
    // 11:30 UTC on the 30th: past midnight in Auckland, still the 30th in Berlin and Los Angeles.
    const due30 = ['auckland', 'berlin', 'la'].map((id) => ({ id, assigneeId: id, dueOn: '2026-12-30' }))
    const noon = setup(due30, '2026-12-30T11:30:00Z')
    await announceOverdueTasks(noon.deps)
    expect(noon.told).toEqual(['auckland'])
    const night = setup(due30, '2026-12-30T23:30:00Z')
    await announceOverdueTasks(night.deps)
    expect(night.told).toEqual(['auckland', 'berlin'])
  })

  it('does not count a task another process announced', async () => {
    const { deps } = setup([{ id: 'late', assigneeId: 'ana', dueOn: '2026-12-29' }], '2026-12-30T10:00:00Z', { announce: async () => false })
    expect(await announceOverdueTasks(deps)).toBe(0)
  })

  it('one failing task is logged and does not keep the others', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { deps } = setup(
      [
        { id: 'broken', assigneeId: 'ana', dueOn: '2026-12-28' },
        { id: 'late', assigneeId: 'ana', dueOn: '2026-12-29' },
      ],
      '2026-12-30T10:00:00Z',
      {
        announce: async (t) => {
          if (t.id === 'broken') throw new Error('database away')
          return true
        },
      },
    )
    expect(await announceOverdueTasks(deps)).toBe(1)
    expect(log).toHaveBeenCalledWith(expect.any(String), { taskId: 'broken', error: 'database away' })
  })
})
