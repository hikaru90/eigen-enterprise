import type { MyWorkItem } from '../core-modules/memory/my-work-tools'
import type { AssignedTaskView } from '$lib/server/memory/assigned-tasks/service'
import { describe, expect, it } from 'vitest'
import { assignedTaskRows, externalTaskRows, groupTaskRows, matchesSearch, segmentOf } from './task-rows'

const now = new Date('2026-12-20T10:00:00.000Z')
const tz = 'Europe/Berlin'

function assigned(over: Partial<AssignedTaskView>): AssignedTaskView {
  return {
    id: 't1',
    title: 'Review migration plan',
    context: '',
    dueOn: null,
    status: 'open',
    createdVia: 'person',
    createdAt: '2026-12-01T10:00:00.000Z',
    completedAt: null,
    assigner: { id: 'ben', name: 'Ben' },
    assignee: { id: 'ana', name: 'Ana' },
    project: null,
    role: 'assignee',
    update: null,
    comments: [],
    ...over,
  }
}

const item = (over: Partial<MyWorkItem>): MyWorkItem => ({
  source: 'reminder',
  id: 'r1',
  title: 'Weekly backup check',
  from: null,
  when: null,
  href: '/m/memory/reminders',
  ...over,
})

describe('Tasks: segments', () => {
  it('done is done; undated open work is to do', () => {
    expect(segmentOf('done', '2026-01-01', now, tz)).toBe('done')
    expect(segmentOf('open', null, now, tz)).toBe('todo')
  })

  it('a due day is overdue only once it has ended in the person’s time zone', () => {
    expect(segmentOf('open', '2026-12-19', now, tz)).toBe('overdue')
    expect(segmentOf('open', '2026-12-20', now, tz)).toBe('todo')
    expect(segmentOf('open', '2026-12-21', now, tz)).toBe('todo')
  })

  it('a due instant is overdue once it is in the past', () => {
    expect(segmentOf('open', '2026-12-20T09:00:00.000Z', now, tz)).toBe('overdue')
    expect(segmentOf('open', '2026-12-20T11:00:00.000Z', now, tz)).toBe('todo')
  })
})

describe('Tasks: rows from the other stores', () => {
  it('turns assigned tasks into rows with their segment', () => {
    const rows = assignedTaskRows(
      [assigned({ id: 'a', dueOn: '2026-12-18' }), assigned({ id: 'b', status: 'done' }), assigned({ id: 'c' })],
      now,
      tz,
    )
    expect(rows.map((r) => [r.key, r.segment])).toEqual([
      ['assigned:a', 'overdue'],
      ['assigned:b', 'done'],
      ['assigned:c', 'todo'],
    ])
  })

  it('keeps only handovers, follow-ups and reminders from my work (own and assigned have their own rows)', () => {
    const rows = externalTaskRows(
      [
        item({ source: 'own', id: 'o' }),
        item({ source: 'assigned', id: 'x' }),
        item({ source: 'handover', id: 'h' }),
        item({ source: 'follow_up', id: 'f', when: '2026-12-19' }),
        item({ source: 'reminder', id: 'r', when: '2026-12-20T08:00:00.000Z' }),
      ],
      now,
      tz,
    )
    expect(rows.map((r) => [r.key, r.segment])).toEqual([
      ['handover:h', 'todo'],
      ['follow_up:f', 'overdue'],
      ['reminder:r', 'overdue'],
    ])
  })

  it('searches titles case-insensitively', () => {
    expect(matchesSearch('Review migration plan', 'MIGRATION')).toBe(true)
    expect(matchesSearch('Review migration plan', 'invoice')).toBe(false)
    expect(matchesSearch('anything', '  ')).toBe(true)
  })
})

describe('Tasks: groups', () => {
  type Own = { id: string; projectEntityId: string | null; projectLabel: string | null; task: boolean }
  const own = (id: string, project: string | null, task = true): Own => ({
    id,
    projectEntityId: project,
    projectLabel: project ? project.toUpperCase() : null,
    task,
  })

  it('projects first in order of their first row, then Inbox, dates from notes, other places', () => {
    const extra = [
      ...assignedTaskRows(
        [assigned({ id: 'a1', project: { id: 'web', label: 'WEB' } }), assigned({ id: 'a2' })],
        now,
        tz,
      ),
      ...externalTaskRows([item({ source: 'handover', id: 'h' })], now, tz),
    ]
    const groups = groupTaskRows(
      [own('o1', 'road'), own('o2', null), own('o3', null, false), own('o4', 'web')],
      extra,
      (o) => o.task,
    )
    expect(groups.map((g) => g.key)).toEqual(['project:road', 'project:web', 'inbox', 'dates', 'elsewhere'])
    expect(groups[1].own.map((o) => o.id)).toEqual(['o4'])
    expect(groups[1].extra.map((r) => r.key)).toEqual(['assigned:a1'])
    expect(groups[2].own.map((o) => o.id)).toEqual(['o2'])
    expect(groups[2].extra.map((r) => r.key)).toEqual(['assigned:a2'])
    expect(groups[3].own.map((o) => o.id)).toEqual(['o3'])
  })

  it('leaves empty groups out', () => {
    expect(groupTaskRows<Own>([], [], () => true)).toEqual([])
  })
})
