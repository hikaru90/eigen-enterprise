import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, runMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<string | null> => 'member'),
  runMock: vi.fn(async (): Promise<unknown> => ({ results: [] })),
}))

vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
vi.mock('$lib/server/org/person-run', () => ({ personRun: runMock }))

import { GET } from './+server'

async function call(user: { id: string } | null, q: string | null) {
  const url = new URL('http://x/api/search')
  if (q !== null) url.searchParams.set('q', q)
  const res = (await GET({ locals: { user }, url } as never)) as Response
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('GET /api/search', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.mockResolvedValue('member')
  })

  it('refuses anonymous callers and people who are not members', async () => {
    expect((await call(null, 'a')).status).toBe(401)
    roleMock.mockResolvedValue(null)
    expect((await call({ id: 'u-x' }, 'a')).status).toBe(403)
    expect(runMock).not.toHaveBeenCalled()
  })

  it('refuses a missing or empty query', async () => {
    expect((await call({ id: 'u1' }, null)).status).toBe(400)
    expect((await call({ id: 'u1' }, '  ')).status).toBe(400)
  })

  it('runs search.quick as the signed-in person', async () => {
    const results = [
      {
        kind: 'module',
        id: 'module:/calendar',
        title: 'Calendar',
        subtitle: null,
        href: '/calendar',
      },
    ]
    runMock.mockResolvedValue({ results })
    const out = await call({ id: 'u1' }, 'cal')
    expect(out).toEqual({ status: 200, body: { results } })
    expect(runMock).toHaveBeenCalledWith({ id: 'u1' }, 'search.quick', { query: 'cal' })
  })
})
