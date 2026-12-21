import { beforeEach, describe, expect, it, vi } from 'vitest'
import { load } from './+page.server'

const { loadProjectDetail, resolveProjectAccess } = vi.hoisted(() => ({
  loadProjectDetail: vi.fn(),
  resolveProjectAccess: vi.fn(async (): Promise<{ systemKey: string | null } | null> => null),
}))
vi.mock('$lib/server/memory/project-detail', () => ({ loadProjectDetail }))
vi.mock('$lib/server/memory/memory-visibility', () => ({ resolveProjectAccess }))
const { listProjectDocuments } = vi.hoisted(() => ({
  listProjectDocuments: vi.fn(async (): Promise<unknown[]> => []),
}))
vi.mock('$lib/server/text-files/service', () => ({ listProjectDocuments }))
const { projectAssignedTasks } = vi.hoisted(() => ({
  projectAssignedTasks: vi.fn(async (): Promise<unknown[]> => []),
}))
vi.mock('$lib/server/memory/assigned-tasks/live', () => ({ assignedTaskDeps: async () => ({}) }))
vi.mock('$lib/server/memory/assigned-tasks/service', () => ({ projectAssignedTasks }))
const { getUserRole } = vi.hoisted(() => ({
  getUserRole: vi.fn(async (): Promise<string | null> => 'member'),
}))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole }))
vi.mock('$lib/server/memory/user-timezone', () => ({
  getUserPreferredTimezone: vi.fn(async () => 'UTC'),
}))

const event = (entityId: string) =>
  ({
    parent: async () => ({}),
    locals: { user: { id: 'u1' } },
    params: { entityId },
    url: new URL(`http://localhost/memory/projects/${entityId}`),
    depends: vi.fn(),
  }) as unknown as Parameters<typeof load>[0]

describe('/m/memory/projects/[entityId]', () => {
  beforeEach(() => vi.clearAllMocks())

  it('404s for an id that cannot be a project (not a uuid) — never a 500 from the database', async () => {
    await expect(load(event('x'))).rejects.toMatchObject({ status: 404 })
    expect(loadProjectDetail).not.toHaveBeenCalled()
  })

  it('404s for a well-formed id with no project (or a colleague’s private one)', async () => {
    loadProjectDetail.mockResolvedValueOnce(null)
    await expect(load(event('7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60'))).rejects.toMatchObject({
      status: 404,
    })
  })

  it('sends the Roadmap system project to its board page — for every member', async () => {
    resolveProjectAccess.mockResolvedValueOnce({ systemKey: 'roadmap' })
    await expect(load(event('7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f61'))).rejects.toMatchObject({
      status: 307,
      location: '/m/memory/projects/roadmap',
    })
    expect(loadProjectDetail).not.toHaveBeenCalled()
  })

  it('a colleague’s shared project loads read-only with its owner', async () => {
    resolveProjectAccess.mockResolvedValueOnce({ systemKey: null })
    loadProjectDetail.mockResolvedValueOnce({
      project: { entityId: 'p1', label: 'Launch' },
      items: [],
      owner: { id: 'u2', name: 'Ana' },
      editable: false,
    })
    const data = (await load(event('7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f62'))) as Record<
      string,
      unknown
    >
    expect(data).toMatchObject({ owner: { id: 'u2', name: 'Ana' }, editable: false, canTidy: false })
  })

  it('an admin may tidy up a colleague’s shared project (owner 2026-12-21)', async () => {
    resolveProjectAccess.mockResolvedValueOnce({ systemKey: null })
    getUserRole.mockResolvedValueOnce('admin')
    loadProjectDetail.mockResolvedValueOnce({
      project: { entityId: 'p1', label: 'Launch', visibility: 'company' },
      items: [],
      owner: { id: 'u2', name: 'Ana' },
      editable: false,
    })
    const data = (await load(event('7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f63'))) as Record<string, unknown>
    expect(data).toMatchObject({ editable: false, canTidy: true })
  })

  it('shows the project’s documents: the Drive files linked to its thoughts', async () => {
    resolveProjectAccess.mockResolvedValueOnce({ systemKey: null })
    loadProjectDetail.mockResolvedValueOnce({
      project: { entityId: 'p1', label: 'Launch' },
      items: [],
      owner: { id: 'u1', name: 'Me' },
      editable: true,
    })
    const doc = {
      id: 'drive-1',
      title: 'Launch plan',
      preview: 'Steps',
      updatedAt: '2026-11-28T10:00:00.000Z',
    }
    listProjectDocuments.mockResolvedValueOnce([doc])
    const data = (await load(event('7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f63'))) as Record<
      string,
      unknown
    >
    expect(listProjectDocuments).toHaveBeenCalledWith('u1', '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f63')
    expect(data.documents).toEqual([doc])
  })

  it('shows the tasks assigned in the project, with the assignee (read-only)', async () => {
    resolveProjectAccess.mockResolvedValueOnce({ systemKey: null })
    loadProjectDetail.mockResolvedValueOnce({ project: { entityId: 'p1', label: 'Launch' }, items: [], owner: { id: 'u1', name: 'Me' }, editable: true })
    const row = { id: 't1', title: 'Draft the post', dueOn: null, status: 'open', completedAt: null, assignee: { id: 'u2', name: 'Ana' }, assigner: { id: 'u1', name: 'Me' } }
    projectAssignedTasks.mockResolvedValueOnce([row])
    const id = '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f63'
    const data = (await load(event(id))) as Record<string, unknown>
    expect(projectAssignedTasks).toHaveBeenCalledWith({}, 'u1', id)
    expect(data.assignedTasks).toEqual([row])
  })
})
