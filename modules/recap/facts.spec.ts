import type { RecapMember } from './types'
import { describe, expect, it } from 'vitest'
import { gatherFacts, hasActivity } from './facts'

const ANNA: RecapMember = { id: 'u-anna', name: 'Anna', roles: ['member'] }
const FROM = new Date('2026-12-02T07:00:00Z')
const TO = new Date('2026-12-03T07:00:00Z')

/** Canned registry reads, by tool name; records every call (tool, input, as whom). */
function reads(answers: Record<string, unknown | ((input: Record<string, unknown>) => unknown)>) {
  const calls: Array<{ tool: string; input: unknown; as: string }> = []
  const read = async <T,>(member: RecapMember, tool: string, input: unknown): Promise<T> => {
    calls.push({ tool, input, as: member.id })
    const a = answers[tool]
    if (a === undefined) throw new Error(`unexpected read ${tool}`)
    return (typeof a === 'function' ? (a as (i: Record<string, unknown>) => unknown)(input as Record<string, unknown>) : a) as T
  }
  return { read, calls }
}

const allOn = async () => true

const FULL = {
  'messages.list_channels': {
    conversations: [
      { id: 'c1', title: '#general', unread: 3 },
      { id: 'c2', title: 'Ben', unread: 0 },
      { id: 'c3', title: '#sales', unread: 1 },
    ],
  },
  'calls.list': {
    calls: [
      { id: 'k1', title: 'Weekly', state: 'ended', endedAt: '2026-12-02T15:00:00Z' },
      { id: 'k2', title: 'Old call', state: 'ended', endedAt: '2026-11-30T15:00:00Z' },
      { id: 'k3', title: 'Live', state: 'active', endedAt: null },
    ],
  },
  'tasks.list': {
    assignedToMe: [
      { title: 'Send offer', status: 'open', createdAt: '2026-12-02T09:00:00Z', completedAt: null, assigner: { name: 'Ben' }, assignee: { name: 'Anna' } },
      { title: 'Older task', status: 'open', createdAt: '2026-11-20T09:00:00Z', completedAt: null, assigner: { name: 'Ben' }, assignee: { name: 'Anna' } },
      { title: 'Done long ago', status: 'done', createdAt: '2026-11-01T09:00:00Z', completedAt: '2026-11-02T09:00:00Z', assigner: { name: 'Ben' }, assignee: { name: 'Anna' } },
    ],
    assignedByMe: [
      { title: 'Fix invoice', status: 'done', createdAt: '2026-11-28T09:00:00Z', completedAt: '2026-12-02T18:00:00Z', assigner: { name: 'Anna' }, assignee: { name: 'Cleo' } },
      { title: 'Still open', status: 'open', createdAt: '2026-11-28T09:00:00Z', completedAt: null, assigner: { name: 'Anna' }, assignee: { name: 'Cleo' } },
    ],
  },
  'drive.list': {
    items: [
      { type: 'file', id: 'f1', name: 'Plan.docx', updatedAt: '2026-12-02T10:00:00Z', trashedAt: null },
      { type: 'folder', id: 'd1', name: 'Folder', updatedAt: '2026-12-02T10:00:00Z', trashedAt: null },
      { type: 'file', id: 'f2', name: 'Old.pdf', updatedAt: '2026-11-01T10:00:00Z', trashedAt: null },
      { type: 'file', id: 'f3', name: 'Gone.pdf', updatedAt: '2026-12-02T11:00:00Z', trashedAt: '2026-12-02T12:00:00Z' },
    ],
  },
  'drive.shared_with_me': {
    items: [
      { type: 'file', id: 'f1', name: 'Plan.docx', updatedAt: '2026-12-02T10:00:00Z', trashedAt: null },
      { type: 'file', id: 'f4', name: 'Budget.xlsx', updatedAt: '2026-12-02T20:00:00Z', trashedAt: null },
    ],
  },
  'coworkers.list': { coworkers: [{ id: 'w1', name: 'Scout', enabled: true }, { id: 'w2', name: 'Idle', enabled: true }] },
  'coworkers.runs': (input: Record<string, unknown>) =>
    input.user_id === 'w1'
      ? {
          runs: [
            { id: 'r1', status: 'done', endedAt: '2026-12-02T12:00:00Z' },
            { id: 'r2', status: 'done', endedAt: '2026-12-02T13:00:00Z' },
            { id: 'r3', status: 'failed', endedAt: '2026-12-02T14:00:00Z' },
            { id: 'r4', status: 'done', endedAt: '2026-11-01T12:00:00Z' },
          ],
        }
      : { runs: [] },
  'calendar.list': {
    occurrences: [
      { title: 'Standup', start: '2026-12-03T08:30:00Z', end: '2026-12-03T08:45:00Z', allDay: false },
      { title: 'Holiday', start: '2026-12-03T00:00:00Z', end: '2026-12-04T00:00:00Z', allDay: true },
    ],
  },
}

describe('gatherFacts', () => {
  it('picks the observations of the window from the member’s own reads, by code', async () => {
    const { read, calls } = reads(FULL)
    const facts = await gatherFacts({ read, active: allOn }, ANNA, { from: FROM, to: TO, timeZone: 'Europe/Berlin', day: '2026-12-03' })
    expect(facts).toEqual({
      window: { from: FROM.toISOString(), to: TO.toISOString() },
      messages: { unread: 4, conversations: [{ title: '#general', unread: 3 }, { title: '#sales', unread: 1 }] },
      calls: { ended: [{ title: 'Weekly', endedAt: '2026-12-02T15:00:00Z' }] },
      tasks: {
        givenToYou: [{ title: 'Send offer', by: 'Ben' }],
        doneForYou: [{ title: 'Fix invoice', by: 'Cleo' }],
        openForYou: 2,
      },
      drive: { changed: 2, names: ['Budget.xlsx', 'Plan.docx'] },
      coworkers: { work: [{ name: 'Scout', runs: 2 }] },
      today: {
        events: [
          { title: 'Holiday', start: '', allDay: true },
          { title: 'Standup', start: '09:30', allDay: false },
        ],
      },
    })
    // Every read runs as the member; the calendar is asked for their local day.
    expect(new Set(calls.map((c) => c.as))).toEqual(new Set(['u-anna']))
    expect(calls.find((c) => c.tool === 'calendar.list')?.input).toEqual({
      from: '2026-12-02T23:00:00.000Z',
      to: '2026-12-03T23:00:00.000Z',
    })
  })

  it('reads nothing from a switched-off module: its section is null', async () => {
    const { read, calls } = reads(FULL)
    const facts = await gatherFacts({ read, active: async (id) => id === 'messages' }, ANNA, { from: FROM, to: TO, timeZone: 'Europe/Berlin', day: '2026-12-03' })
    expect(facts.calls).toBeNull()
    expect(facts.tasks).toBeNull()
    expect(facts.drive).toBeNull()
    expect(facts.coworkers).toBeNull()
    expect(facts.today).toBeNull()
    expect(calls.map((c) => c.tool)).toEqual(['messages.list_channels'])
  })

  it('a failing read fails the recap (never a silently thinner one)', async () => {
    const { read } = reads({ ...FULL, 'calls.list': () => { throw new Error('calls down') } })
    await expect(gatherFacts({ read, active: allOn }, ANNA, { from: FROM, to: TO, timeZone: 'Europe/Berlin', day: '2026-12-03' })).rejects.toThrow('calls down')
  })
})

describe('hasActivity', () => {
  const empty = {
    window: { from: FROM.toISOString(), to: TO.toISOString() },
    messages: { unread: 0, conversations: [] },
    calls: { ended: [] },
    tasks: { givenToYou: [], doneForYou: [], openForYou: 3 },
    drive: { changed: 0, names: [] },
    coworkers: { work: [] },
    today: { events: [{ title: 'Standup', start: '09:30', allDay: false }] },
  }
  it('nothing happened: open tasks and today’s calendar alone are no news', () => {
    expect(hasActivity(empty)).toBe(false)
  })
  it('any observation in the window is news', () => {
    expect(hasActivity({ ...empty, messages: { unread: 1, conversations: [{ title: '#general', unread: 1 }] } })).toBe(true)
    expect(hasActivity({ ...empty, drive: { changed: 1, names: ['a'] } })).toBe(true)
    expect(hasActivity({ ...empty, tasks: { givenToYou: [], doneForYou: [{ title: 'x', by: 'Cleo' }], openForYou: 0 } })).toBe(true)
  })
})
