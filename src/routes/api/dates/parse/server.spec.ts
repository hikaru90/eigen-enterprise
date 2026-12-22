import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, runMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<string | null> => 'member'),
  runMock: vi.fn(async (): Promise<unknown> => ({ day: '2026-12-25', time: null })),
}))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
vi.mock('$lib/server/org/person-run', () => ({ personRun: runMock }))

import { POST } from './+server'

async function call(user: { id: string } | null, body: string) {
  const res = (await POST({ locals: { user }, request: new Request('http://x/', { method: 'POST', body }) } as never)) as Response
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}
const words = JSON.stringify({ text: 'Christmas', timeZone: 'Europe/Berlin', withTime: false })

describe('POST /api/dates/parse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.mockResolvedValue('member')
  })
  it('is for members only', async () => {
    expect((await call(null, words)).status).toBe(401)
    roleMock.mockResolvedValue(null)
    expect((await call({ id: 'x' }, words)).status).toBe(403)
    expect(runMock).not.toHaveBeenCalled()
  })
  it('refuses a body that is not one', async () => {
    for (const body of ['{', 'null', '{}']) expect((await call({ id: 'u1' }, body)).status).toBe(400)
  })
  it('runs dates.parse as the signed-in person', async () => {
    expect(await call({ id: 'u1' }, words)).toEqual({ status: 200, body: { day: '2026-12-25', time: null } })
    expect(runMock).toHaveBeenCalledWith({ id: 'u1' }, 'dates.parse', { text: 'Christmas', time_zone: 'Europe/Berlin', with_time: false })
  })
  it('says plainly when the date could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    runMock.mockRejectedValue(new Error('no gateway'))
    const out = await call({ id: 'u1' }, words)
    expect(out.status).toBe(502)
    expect(out.body.error).toBeTruthy()
  })
})
