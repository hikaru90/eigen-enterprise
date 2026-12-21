import { describe, expect, it } from 'vitest'
import {
  boardViewOf,
  canMove,
  focusAfter,
  groupForList,
  KANBAN_COLUMNS,
  kanbanColumns,
  placeInColumn,
  priorityByProject,
  progressPct,
  sparklinePoints,
  timelineLayout,
} from './projects-board'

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
  it('reads the view from the URL, the board by default (owner 2026-12-20)', () => {
    expect(boardViewOf('list')).toBe('list')
    expect(boardViewOf('timeline')).toBe('timeline')
    expect(boardViewOf(null)).toBe('kanban')
    expect(boardViewOf('gantt')).toBe('kanban')
  })

  it('orders the board columns Someday, Active, Done', () => {
    expect(KANBAN_COLUMNS).toEqual(['someday', 'active', 'completed'])
  })

  it('derives priority from each owner’s focus order: top third high, middle medium, rest low', () => {
    const p = (id: string, owner: string, focusRank: number | null, status = 'active') => ({
      id,
      owner: { id: owner },
      focusRank,
      status,
    })
    const out = priorityByProject([
      p('a1', 'ana', 1),
      p('a2', 'ana', 2),
      p('a3', 'ana', 3),
      p('a4', 'ana', null),
      p('a5', 'ana', 5),
      p('a6', 'ana', 6),
      p('b1', 'ben', null),
      p('s1', 'ana', null, 'someday'),
      p('d1', 'ana', 1, 'completed'),
    ])
    expect(out.get('a1')).toBe('high')
    expect(out.get('a2')).toBe('high')
    expect(out.get('a3')).toBe('medium')
    expect(out.get('a5')).toBe('medium')
    expect(out.get('a6')).toBe('low')
    // Unranked active projects come after the ranked ones.
    expect(out.get('a4')).toBe('low')
    // One active project alone is the owner's top priority.
    expect(out.get('b1')).toBe('high')
    expect(out.get('s1')).toBe('low')
    expect(out.has('d1')).toBe(false)
  })

  it('progress is done over all tasks, 0 without tasks', () => {
    expect(progressPct({ done: 6, total: 8 })).toBe(75)
    expect(progressPct({ done: 1, total: 3 })).toBe(33)
    expect(progressPct({ done: 0, total: 0 })).toBe(0)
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

  it('orders a column by the person’s arrangement, the rest after it, the Roadmap leading the rest', () => {
    const cols = kanbanColumns(
      [p('a'), p('r', { roadmap: true }), p('b'), p('c')],
      { active: ['c', 'x', 'a'] },
    )
    expect(cols.active.map((x) => x.id)).toEqual(['c', 'a', 'r', 'b'])
    expect(kanbanColumns([p('a'), p('r', { roadmap: true })]).active.map((x) => x.id)).toEqual(['r', 'a'])
  })

  it('keeps a card dragged below the Roadmap there (owner 2026-12-21: the arrangement wins)', () => {
    const cols = kanbanColumns([p('r', { roadmap: true }), p('k')], { active: ['k', 'r'] })
    expect(cols.active.map((x) => x.id)).toEqual(['k', 'r'])
  })

  it('places a dropped card before another, or at the end, keeping arranged ids the filter hides', () => {
    expect(placeInColumn(['a', 'b', 'c'], [], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(placeInColumn(['a', 'b', 'c'], [], 'a', null)).toEqual(['b', 'c', 'a'])
    expect(placeInColumn(['a', 'b'], ['h', 'a'], 'b', 'a')).toEqual(['b', 'a', 'h'])
    // A card coming from another column lands where it was dropped.
    expect(placeInColumn(['a', 'b'], [], 'n', 'b')).toEqual(['a', 'n', 'b'])
    // Dropped on its own place (the upper half of itself): it stays, never jumps to the end.
    expect(placeInColumn(['a', 'b', 'c'], [], 'a', 'a')).toEqual(['a', 'b', 'c'])
    expect(placeInColumn(['a', 'b', 'c'], [], 'b', 'b')).toEqual(['a', 'b', 'c'])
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
