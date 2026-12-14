import { describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { HandoverError } from '$lib/server/memory/handover/service'
import type { ToolContext } from '$lib/kernel/types'
import { MY_WORK_TOOL_NAMES } from './manifest'
import { createMyWorkTools, type MyWorkResult } from './my-work-tools'

const ctx: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['member'] }, requestId: 'r1' }

const SOURCES: Record<string, unknown> = {
  'memory.list_tasks': {
    tasks: [
      { id: 't1', thoughtId: 'th1', kind: 'task', title: 'Write the offer', status: 'open', dueAt: '2026-12-05T09:00:00.000Z', project: { id: 'p1', label: 'Acme' }, createdAt: '2026-12-01T00:00:00.000Z' },
    ],
  },
  'tasks.list': {
    assignedToMe: [
      { id: 'a1', title: 'Check the invoice', dueOn: '2026-12-04', status: 'open', assigner: { id: 'u2', name: 'Ana' } },
      { id: 'a2', title: 'Handover: billing', dueOn: null, status: 'open', assigner: { id: 'u3', name: 'Ben' } },
      { id: 'a3', title: 'Done already', dueOn: null, status: 'done', assigner: { id: 'u2', name: 'Ana' } },
    ],
    assignedByMe: [{ id: 'b1', title: 'Not mine to do', dueOn: null, status: 'open', assigner: { id: 'u1', name: 'Me' } }],
  },
  'handover.list': { handovers: [{ id: 'h1', title: 'Ben leaves', owner: { id: 'u3', name: 'Ben' } }] },
  'handover.get': {
    id: 'h1',
    title: 'Ben leaves',
    owner: { id: 'u3', name: 'Ben' },
    entries: [
      { id: 'e1', topic: 'billing', sentence: 'Run billing monthly.', status: 'in_progress', link: null, assignee: { id: 'u1', name: 'Me' }, assignedTask: { id: 'a2', status: 'open' } },
      { id: 'e2', topic: 'other', sentence: 'Not for me.', status: 'for_info', link: null, assignee: { id: 'u9', name: 'Zoe' }, assignedTask: null },
    ],
  },
  'contacts.follow_ups': {
    followUps: [{ id: 'c1', name: 'Carla Weiss', nextFollowUpOn: '2026-12-03', nextStep: 'Send the deck', due: 'today', daysFromToday: 0 }],
  },
  'reminders.list': {
    reminders: [
      { id: 'r1', title: 'Timesheet', status: 'active', nextAt: '2026-12-08T08:00:00.000Z', due: { oldestAt: '2026-12-02T08:00:00.000Z', latestAt: '2026-12-02T08:00:00.000Z', count: 1 } },
      { id: 'r2', title: 'Nothing due', status: 'active', nextAt: '2026-12-09T08:00:00.000Z', due: null },
    ],
  },
}

const runner =
  (overrides: Record<string, () => unknown> = {}) =>
  async (_ctx: ToolContext, name: string) => {
    if (overrides[name]) return overrides[name]()
    if (!(name in SOURCES)) throw new Error(`unexpected tool ${name}`)
    return SOURCES[name]
  }

async function myWork(run = runner()): Promise<MyWorkResult> {
  const [tool] = createMyWorkTools({ run })
  return (await tool.handler(ctx, {})) as MyWorkResult
}

describe('memory.my_work', () => {
  it('is one read tool owned by memory, open to every member', () => {
    const tools = createMyWorkTools({ run: runner() })
    expect(tools.map((t) => t.name)).toEqual([...MY_WORK_TOOL_NAMES])
    expect(tools[0].auditClass).toBe('read')
    expect(tools[0].module).toBe('memory')
    expect(tools[0].permission.roles).toEqual(['admin', 'member', 'agent'])
  })

  it('lists everything assigned to me, each row saying where it comes from and linking there, soonest first, undated last', async () => {
    const out = await myWork()
    expect(out.items.map((i) => [i.source, i.id, i.title, i.href])).toEqual([
      ['reminder', 'r1', 'Timesheet', '/m/memory/reminders'],
      ['follow_up', 'c1', 'Carla Weiss: Send the deck', '/m/email/people/c1'],
      ['assigned', 'a1', 'Check the invoice', '/m/memory/projects#assigned'],
      ['own', 't1', 'Write the offer', '/m/memory/projects#own'],
      ['handover', 'e1', 'billing: Run billing monthly.', '/m/memory/projects#assigned'],
    ])
    expect(out.items.find((i) => i.id === 'a1')?.from).toBe('Ana')
    expect(out.items.find((i) => i.id === 'e1')?.from).toBe('Ben leaves')
    expect(out.unavailable).toEqual([])
  })

  it('shows a handover entry once: its assigned task is the same work', async () => {
    const out = await myWork()
    expect(out.items.some((i) => i.id === 'a2')).toBe(false)
    expect(out.items.some((i) => i.id === 'a3' || i.id === 'b1' || i.id === 'r2' || i.id === 'e2')).toBe(false)
  })

  it('names a source whose plugin is off instead of hiding it', async () => {
    const off = () => {
      throw new KernelError('module_inactive', 'Contacts is off')
    }
    const out = await myWork(runner({ 'contacts.follow_ups': off }))
    expect(out.unavailable).toEqual([{ source: 'follow_up', reason: 'Contacts is off' }])
    expect(out.items.some((i) => i.source === 'follow_up')).toBe(false)
  })

  it('names a source that refuses this person (not a member of it) instead of failing the whole list', async () => {
    const refused = () => {
      throw new HandoverError('forbidden', 'Handovers are for the members of this company.')
    }
    const out = await myWork(runner({ 'handover.list': refused }))
    expect(out.unavailable).toEqual([{ source: 'handover', reason: 'Handovers are for the members of this company.' }])
    expect(out.items.some((i) => i.source === 'handover')).toBe(false)
    expect(out.items.length).toBeGreaterThan(0)
  })

  it('fails loud on any other error', async () => {
    const boom = () => {
      throw new Error('db down')
    }
    await expect(myWork(runner({ 'reminders.list': boom }))).rejects.toThrow('db down')
  })

  it('reads only requested sources when sources is passed (no duplicate own/assigned fetches)', async () => {
    const calls: string[] = []
    const base = runner()
    const spy: RunTool = async (c, name, input) => {
      calls.push(name)
      return base(c, name, input)
    }
    const [tool] = createMyWorkTools({ run: spy })
    const out = (await tool.handler(ctx, { sources: ['handover', 'follow_up', 'reminder'] })) as MyWorkResult
    expect(calls).not.toContain('memory.list_tasks')
    expect(calls).not.toContain('tasks.list')
    expect(out.items.map((i) => i.source)).toEqual(['reminder', 'follow_up', 'handover'])
  })
})
