import { describe, expect, it, vi } from 'vitest'

const removeTask = vi.fn(async (_u: string, _id: string) => ({ ok: true }) as { ok: boolean; reason?: string })
const deleteThought = vi.fn(async (_u: string, _id: string) => ({ ok: true }))
vi.mock('$lib/server/memory/own-tasks', () => ({ liveOwnTaskService: async () => ({ remove: removeTask }) }))
vi.mock('$lib/server/memory/delete-thought', () => ({ deleteThoughtForUser: deleteThought }))

import { liveRouteDeps } from './route-tools'

// Contribute 9af1e732: changing a filed task to a document passed `task:<uuid>` as a thought id.
describe('memory.route_input change (unfile)', () => {
  it('removes a filed task by its task id, not as a thought uuid', async () => {
    const deps = await liveRouteDeps()
    await deps.unfile('task', 'u1', 'task:52a832be-0000-4000-8000-000000000000')
    expect(removeTask).toHaveBeenCalledWith('u1', 'task:52a832be-0000-4000-8000-000000000000')
    expect(deleteThought).not.toHaveBeenCalled()
  })

  it('removes a remembered thought by its uuid', async () => {
    const deps = await liveRouteDeps()
    await deps.unfile('remember', 'u1', '52a832be-0000-4000-8000-000000000001')
    expect(deleteThought).toHaveBeenCalledWith('u1', '52a832be-0000-4000-8000-000000000001')
  })

  it('fails loud when the filed task could not be removed', async () => {
    removeTask.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    const deps = await liveRouteDeps()
    await expect(deps.unfile('task', 'u1', 'task:x')).rejects.toThrow(/could not be removed/)
  })
})
