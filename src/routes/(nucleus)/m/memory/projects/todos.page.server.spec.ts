import { describe, expect, it, vi } from 'vitest'
import { memoryAssignedTaskStore } from '$lib/server/memory/assigned-tasks/memory-store'
import type { AssignedTaskDeps } from '$lib/server/memory/assigned-tasks/service'

const { depsHolder } = vi.hoisted(() => ({ depsHolder: { deps: null as unknown } }))

const { loadTimelineMock } = vi.hoisted(() => ({
  loadTimelineMock: vi.fn(async (event: { locals: App.Locals }) => ({
    user: event.locals.user,
    prefetchedTimeline: [],
  })),
}))

vi.mock('$lib/server/memory/assigned-tasks/live', () => ({
  assignedTaskDeps: async () => depsHolder.deps,
}))
vi.mock('../../../../timeline/timeline-page-load', () => ({
  loadTimelinePageData: loadTimelineMock,
}))

const { execute } = vi.hoisted(() => ({
  execute: vi.fn(async (name: string, _input: unknown, _ctx: unknown) =>
    (name === 'memory.team_overview'
      ? { days: 7, timeZone: 'UTC', rows: [], unavailable: [] }
      : name === 'memory.company_projects'
        ? { projects: [] }
        : { items: [], unavailable: [] }) as unknown,
  ),
}))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ registry: { execute } }) }))
vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: async (id: string) => (id === 'stranger' ? null : 'member'),
  kernelRolesFor: () => ['member'],
}))

import { assignTask } from '$lib/server/memory/assigned-tasks/service'
import { actions, load } from './+page.server'
import { privacyOff } from '$lib/server/privacy/rule'

const people = [
  { id: 'alex', name: 'Alex', email: 'alex@k.co' },
  { id: 'ony', name: 'Ony', email: 'ony@k.co' },
  { id: 'sam', name: 'Sam', email: 'sam@k.co' },
]

function setup() {
  const deps: AssignedTaskDeps = {
    store: memoryAssignedTaskStore(),
    directory: {
      get: async (id) => people.find((p) => p.id === id) ?? null,
      list: async () => people,
      formerName: async () => null,
      privacy: privacyOff,
    },
    notify: vi.fn(async () => {}),
    coworkerWork: async () => {
      throw new Error('no AI co-workers in this spec')
    },
    projects: { get: async () => null, visible: async () => [] },
    coworkerDelegation: async () => {
      throw new Error('no AI co-workers in this spec')
    },
  }
  depsHolder.deps = deps
  return deps
}

const as = (id: string, search = '') => ({
  parent: async () => ({}),
  url: new URL(`http://x/m/memory/projects${search}`),
  locals: { user: { id, name: id } } as unknown as App.Locals,
})
const post = (id: string, fields: Record<string, string>) => {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return {
    ...as(id),
    request: new Request('http://x/m/memory/projects', { method: 'POST', body: form }),
  }
}
type Ev = Parameters<typeof load>[0]
type ActEv = Parameters<(typeof actions)['complete']>[0]

describe('Projects page todos: everything assigned to me (wish b3333130)', () => {
  it('reads only external memory.my_work sources through the registry without duplicating own/assigned tasks', async () => {
    setup()
    execute.mockClear()
    loadTimelineMock.mockClear()
    const items = [{ source: 'reminder', id: 'r1', title: 'Timesheet', from: null, when: '2026-12-02', href: '/m/memory/reminders' }]
    execute.mockImplementationOnce(async () => ({ items, unavailable: [] }))
    const data = (await load(as('ony') as unknown as Ev)) as { myWork: { items: unknown[] } }
    expect(loadTimelineMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ from: null, to: null, includeUndated: true, includeProjects: false }),
    )
    expect(execute).toHaveBeenCalledWith(
      'memory.my_work',
      { sources: ['handover', 'follow_up', 'reminder'], from: null, to: null, includeUndated: true },
      expect.objectContaining({ principal: { id: 'ony', kind: 'human', roles: ['member'] } }),
    )
    expect(data.myWork.items).toEqual(items)
  })

  it('threads the top-right date range URL params to timeline, team, projects and my_work', async () => {
    setup()
    execute.mockClear()
    loadTimelineMock.mockClear()
    const from = '2026-12-01T00:00:00.000Z'
    const to = '2026-12-08T23:59:59.999Z'
    const search = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&undated=0&rangeLabel=Last+week`
    const data = (await load(as('ony', search) as unknown as Ev)) as {
      dateRange: { from: string | null; to: string | null; includeUndated: boolean; label: string }
    }
    expect(data.dateRange).toEqual({ from, to, includeUndated: false, label: 'Last week' })
    expect(loadTimelineMock).toHaveBeenCalledWith(
      expect.anything(),
      { from, to, includeUndated: false, includeProjects: false },
    )
    expect(execute).toHaveBeenCalledWith(
      'memory.team_overview',
      { from, to },
      expect.anything(),
    )
    expect(execute).toHaveBeenCalledWith(
      'memory.company_projects',
      { from, to },
      expect.anything(),
    )
    expect(execute).toHaveBeenCalledWith(
      'memory.my_work',
      { sources: ['handover', 'follow_up', 'reminder'], from, to, includeUndated: false },
      expect.anything(),
    )
  })

  it('refuses someone who is no member of this company', async () => {
    setup()
    await expect(load(as('stranger') as unknown as Ev)).rejects.toMatchObject({ status: 403 })
  })
})

describe('Memory › Tasks page: assigned tasks', () => {
  it('loads the tasks assigned to and by the signed-in member next to their own timeline', async () => {
    const deps = setup()
    await assignTask(
      deps,
      { userId: 'alex', via: 'person' },
      { assigneeId: 'ony', title: 'Book the venue' },
    )
    const data = (await load(as('ony') as unknown as Ev)) as {
      assigned: { assignedToMe: Array<{ title: string }> }
      prefetchedTimeline: unknown
    }
    expect(data.prefetchedTimeline).toEqual([])
    expect(data.assigned.assignedToMe.map((t) => t.title)).toEqual(['Book the venue'])
  })

  it('the assignee completes and comments; the assigner marks it seen; a stranger gets a 404 message', async () => {
    const deps = setup()
    const t = await assignTask(
      deps,
      { userId: 'alex', via: 'person' },
      { assigneeId: 'ony', title: 'Book the venue' },
    )
    expect(
      await actions.comment(
        post('ony', { task_id: t.id, body: 'Booked a shortlist.' }) as unknown as ActEv,
      ),
    ).toEqual({ taskId: t.id, ok: true })
    expect(await actions.complete(post('ony', { task_id: t.id }) as unknown as ActEv)).toEqual({
      taskId: t.id,
      ok: true,
    })
    expect(await actions.seen(post('alex', { task_id: t.id }) as unknown as ActEv)).toEqual({
      taskId: t.id,
      ok: true,
    })
    const refused = (await actions.complete(
      post('sam', { task_id: t.id }) as unknown as ActEv,
    )) as {
      status: number
      data: { error: string; agent: { attempted: string; input: unknown; code: string } }
    }
    expect(refused.status).toBe(404)
    expect(refused.data.error).toMatch(/not found/)
    expect(refused.data.agent).toMatchObject({
      attempted: 'Completing an assigned task on /m/memory/projects',
      input: { task_id: t.id },
      code: 'AssignedTaskError',
    })
    const twice = (await actions.complete(post('ony', { task_id: t.id }) as unknown as ActEv)) as {
      status: number
    }
    expect(twice.status).toBe(400)
  })
})
