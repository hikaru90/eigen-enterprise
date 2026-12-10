import { describe, expect, it } from 'vitest'
import { inboxItemsFrom } from './inbox-sources'

const person = (id: string, name: string) => ({ id, name })

describe('inbox sources', () => {
  it('a question ticked off in Needs you leaves the bell too', () => {
    const q = (id: string) => ({ id, text: id, author: person('ony', 'Ony'), createdAt: '2026-11-27T10:00:00.000Z' })
    const items = inboxItemsFrom({ reminders: [], questions: [q('q1'), q('q2')], tasks: { assignedToMe: [], updates: [] }, notices: [], mentions: [], done: new Set(['question:q1']) })
    expect(items.map((i) => i.key)).toEqual(['question:q2'])
  })

  it('maps questions for me, tasks given to me, news on tasks I gave and co-worker results into items with stable keys', () => {
    const items = inboxItemsFrom({
      done: new Set(),
      reminders: [],
      questions: [{ id: 'q1', text: 'Van key?', author: person('ony', 'Ony'), createdAt: '2026-11-27T10:00:00.000Z' }],
      tasks: {
        assignedToMe: [
          { id: 't1', title: 'Ship it', assigner: person('kim', 'Kim'), assignee: person('me', 'Me'), createdAt: '2026-11-26T10:00:00.000Z', update: { kind: 'assigned', at: '2026-11-26T10:00:00.000Z' } },
        ],
        updates: [
          { id: 't2', title: 'Invoice', assigner: person('me', 'Me'), assignee: person('sam', 'Sam'), createdAt: '2026-11-20T10:00:00.000Z', update: { kind: 'completed', at: '2026-11-27T11:00:00.000Z' } },
        ],
      },
      mentions: [],
      notices: [{ run: { id: 'r1', status: 'done' }, coworker: person('cw', 'Scout'), at: '2026-11-27T12:00:00.000Z', href: '/messages?c=1' }],
    })
    expect(items).toEqual([
      { key: 'question:q1', kind: 'question', title: 'Ony asks', detail: 'Van key?', href: '/m/memory/questions?for=me#question-q1', at: '2026-11-27T10:00:00.000Z' },
      { key: 'task:t1:2026-11-26T10:00:00.000Z', kind: 'task', title: 'Kim gave you a task', detail: 'Ship it', href: '/m/memory/projects#assigned', at: '2026-11-26T10:00:00.000Z' },
      { key: 'task:t2:2026-11-27T11:00:00.000Z', kind: 'task_update', title: 'Sam completed your task', detail: 'Invoice', href: '/m/memory/projects#assigned', at: '2026-11-27T11:00:00.000Z' },
      { key: 'coworker:r1', kind: 'coworker', title: 'Scout finished', detail: 'A result is waiting on you', href: '/messages?c=1', at: '2026-11-27T12:00:00.000Z' },
    ])
  })

  it('an open task without news keeps its creation as its moment; a comment reads as a comment', () => {
    const items = inboxItemsFrom({
      done: new Set(),
      reminders: [],
      questions: [],
      tasks: {
        assignedToMe: [{ id: 't1', title: 'A', assigner: person('kim', 'Kim'), assignee: person('me', 'Me'), createdAt: '2026-11-26T10:00:00.000Z', update: null }],
        updates: [{ id: 't2', title: 'B', assigner: person('me', 'Me'), assignee: person('sam', 'Sam'), createdAt: '2026-11-20T10:00:00.000Z', update: { kind: 'commented', at: '2026-11-27T11:00:00.000Z' } }],
      },
      mentions: [],
      notices: [{ run: { id: 'r1', status: 'stopped' }, coworker: person('cw', 'Scout'), at: '2026-11-27T12:00:00.000Z', href: '/x' }],
    })
    expect(items.map((i) => [i.key, i.title])).toEqual([
      ['task:t1:2026-11-26T10:00:00.000Z', 'Kim gave you a task'],
      ['task:t2:2026-11-27T11:00:00.000Z', 'Sam commented on your task'],
      ['coworker:r1', 'Scout stopped'],
    ])
  })

  it('maps mentions in channel messages and thread replies to items that link to the message', () => {
    const items = inboxItemsFrom({
      done: new Set(),
      reminders: [],
      questions: [],
      tasks: { assignedToMe: [], updates: [] },
      notices: [],
      mentions: [
        { messageId: 'm1', conversationId: 'c 1', parentId: null, where: '#general', author: person('kim', 'Kim'), body: 'hey  @bea\nthe van?', at: '2026-11-27T13:00:00.000Z' },
        { messageId: 'm2', conversationId: 'c1', parentId: 'p1', where: '#ops', author: person('sam', 'Sam'), body: '@bea agree', at: '2026-11-27T14:00:00.000Z' },
      ],
    })
    expect(items).toEqual([
      { key: 'mention:m1', kind: 'mention', title: 'Kim mentioned you in #general', detail: 'hey @bea the van?', href: '/messages?c=c%201', at: '2026-11-27T13:00:00.000Z' },
      { key: 'mention:m2', kind: 'mention', title: 'Sam mentioned you in a thread in #ops', detail: '@bea agree', href: '/messages?c=c1&t=p1', at: '2026-11-27T14:00:00.000Z' },
    ])
  })

  // Contribute a9c7441f: a due reminder is in the bell, unread again at each new occurrence.
  it('lists a due reminder, keyed by its latest occurrence', () => {
    const items = inboxItemsFrom({
      done: new Set(),
      reminders: [{ id: 'rem1', title: 'LinkedIn posts', note: 'Prepare', due: { oldestAt: '2026-11-23T08:00:00.000Z', latestAt: '2026-11-30T08:00:00.000Z', count: 2 } }],
      questions: [],
      tasks: { assignedToMe: [], updates: [] },
      mentions: [],
      notices: [],
    })
    expect(items).toEqual([
      { key: 'reminder:rem1:2026-11-30T08:00:00.000Z', kind: 'reminder', title: 'Reminder: LinkedIn posts', detail: 'Prepare (2 open)', href: '/m/memory/reminders', at: '2026-11-30T08:00:00.000Z' },
    ])
  })
})
