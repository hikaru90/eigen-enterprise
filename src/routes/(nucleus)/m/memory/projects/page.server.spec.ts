import { describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({
  execute: vi.fn(async (name: string, _input: unknown, _ctx: unknown) =>
    (name === 'memory.team_overview'
      ? { days: 7, timeZone: 'UTC', rows: [], unavailable: [] }
      : { projects: [] }) as unknown,
  ),
}))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ registry: { execute } }) }))
vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: async (id: string) => (id === 'stranger' ? null : 'member'),
  kernelRolesFor: () => ['member'],
}))
vi.mock('$lib/server/memory/user-timezone', () => ({ getUserPreferredTimezone: async () => 'Europe/Berlin' }))

import { load } from './+page.server'

type Ev = Parameters<typeof load>[0]
const as = (id: string, search = '') =>
  ({
    parent: async () => ({}),
    url: new URL(`http://x/m/memory/projects${search}`),
    locals: { user: { id, name: id } } as unknown as App.Locals,
  }) as unknown as Ev

/** Memory › Projects (owner 2026-12-20: Projects · Tasks tabs): team and projects only; tasks are their own tab. */
describe('Projects page load', () => {
  it('reads the team and the projects as the member, in the top-right date range, and no tasks', async () => {
    execute.mockClear()
    const from = '2026-12-01T00:00:00.000Z'
    const to = '2026-12-08T23:59:59.999Z'
    const data = (await load(as('ony', `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&who=sam`))) as Record<
      string,
      unknown
    >
    expect(execute).toHaveBeenCalledWith('memory.team_overview', { from, to }, expect.anything())
    expect(execute).toHaveBeenCalledWith('memory.company_projects', { who: 'sam', from, to }, expect.anything())
    expect(execute).not.toHaveBeenCalledWith('memory.my_work', expect.anything(), expect.anything())
    expect(data).toMatchObject({ who: 'sam', preferredTimezone: 'Europe/Berlin', projects: [] })
    expect(data).not.toHaveProperty('assigned')
  })

  it('refuses someone who is no member of this company', async () => {
    await expect(load(as('stranger'))).rejects.toMatchObject({ status: 403 })
  })
})
