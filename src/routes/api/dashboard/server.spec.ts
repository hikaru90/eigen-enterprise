import { beforeEach, describe, expect, it, vi } from 'vitest'

const dashboardForMock = vi.hoisted(() => vi.fn(async (): Promise<unknown> => ({ overview: { modules: [] } })))
vi.mock('$lib/server/overview/dashboard-for', () => ({ dashboardFor: dashboardForMock }))

import { _deps, GET } from './+server'

describe('GET /api/dashboard (the browser keeps the dashboard and refreshes it from here)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refuses anonymous callers', async () => {
    await expect(GET({ locals: { user: null } } as never)).rejects.toMatchObject({ status: 401 })
    expect(dashboardForMock).not.toHaveBeenCalled()
  })

  it('answers the same dashboard the page shows, read as the signed-in person', async () => {
    const event = { locals: { user: { id: 'u1' } } }
    const res = (await GET(event as never)) as Response
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ overview: { modules: [] } })
    expect(dashboardForMock).toHaveBeenCalledWith(event, { id: 'u1' }, _deps.run)
  })
})
