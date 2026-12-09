import { describe, expect, it } from 'vitest'
import { boardViewOf, canMove, focusAfter, groupForList, kanbanColumns, sparklinePoints, timelineLayout } from './projects-board'

const p = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  gtdGroup: 'active' as const,
  status: 'active',
  roadmap: false,
  owner: { id: 'u1' },
  createdAt: '2026-12-01T00:00:00Z',
  deadline: null as string | null,
  milestones: [] as Array<{ label: string; date: string | null; done: boolean }>,
  ...over,
})

describe('projects board', () => {
  it('reads the view from the URL, list by default', () => {
    expect(boardViewOf('kanban')).toBe('kanban')
    expect(boardViewOf('timeline')).toBe('timeline')
    expect(boardViewOf(null)).toBe('list')
    expect(boardViewOf('gantt')).toBe('list')
  })

  it('groups in GTD order, drops empty groups, roadmap first', () => {
    const groups = groupForList([
      p('a', { gtdGroup: 'done', status: 'completed' }),
      p('b'),
      p('r', { roadmap: true }),
      p('s', { gtdGroup: 'stalled' }),
    ])
    expect(groups.map((g) => g.group)).toEqual(['stalled', 'active', 'done'])
    expect(groups[1].projects.map((x) => x.id)).toEqual(['r', 'b'])
  })

  it('puts stalled and waiting projects in the active column', () => {
    const cols = kanbanColumns([
      p('s', { gtdGroup: 'stalled' }),
      p('w', { gtdGroup: 'waiting' }),
      p('d', { gtdGroup: 'someday', status: 'someday' }),
      p('c', { gtdGroup: 'done', status: 'completed' }),
    ])
    expect(cols.active.map((x) => x.id)).toEqual(['s', 'w'])
    expect(cols.someday.map((x) => x.id)).toEqual(['d'])
    expect(cols.completed.map((x) => x.id)).toEqual(['c'])
  })

  it('lets only the owner move a card', () => {
    expect(canMove(p('a'), 'u1')).toBe(true)
    expect(canMove(p('a'), 'u2')).toBe(false)
  })

  it('computes the focus anchor for one step up or down', () => {
    expect(focusAfter(['a', 'b', 'c'], 'b', -1)).toEqual({ after: null })
    expect(focusAfter(['a', 'b', 'c'], 'a', 1)).toEqual({ after: 'b' })
    expect(focusAfter(['a', 'b', 'c'], 'c', 1)).toBeNull()
    expect(focusAfter(['a', 'b'], 'x', 1)).toBeNull()
  })

  it('lays bars from creation to deadline with milestones and today inside the range', () => {
    const now = new Date('2026-12-09T00:00:00Z')
    const layout = timelineLayout(
      [
        p('a', { createdAt: '2026-12-01T00:00:00Z', deadline: '2026-12-21', milestones: [{ label: 'M', date: '2026-12-11', done: false }, { label: 'X', date: null, done: false }] }),
        p('u'),
      ],
      now,
    )
    expect(layout.undated.map((x) => x.id)).toEqual(['u'])
    const row = layout.rows[0]
    expect(row.leftPct).toBeGreaterThan(0)
    expect(row.leftPct + row.widthPct).toBeLessThan(100)
    expect(row.milestones).toHaveLength(1)
    expect(row.milestones[0].pct).toBeGreaterThan(row.leftPct)
    expect(layout.todayPct).toBeGreaterThan(row.leftPct)
    expect(layout.todayPct).toBeLessThan(row.milestones[0].pct)
  })

  it('draws a sparkline scaled to the highest day', () => {
    expect(sparklinePoints([], 60, 20)).toBe('')
    expect(sparklinePoints([0, 2, 1], 64, 20)).toBe('2,18 32,2 62,10')
    expect(sparklinePoints([0, 0], 10, 10)).toBe('2,8 8,8')
  })
})
