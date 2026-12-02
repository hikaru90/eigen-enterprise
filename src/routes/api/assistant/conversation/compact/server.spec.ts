import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, compactMock } = vi.hoisted(() => ({ roleMock: vi.fn(), compactMock: vi.fn() }))

vi.mock('$lib/server/auth/user-role', () => ({
  MEMBER_ROLES: ['owner', 'admin', 'member'],
  getUserRole: roleMock,
}))
vi.mock('$lib/server/agent-runs/source', () => ({
  agentRunsSource: () => ({ compact: compactMock }),
}))

import { POST } from './+server'

type Ev = Parameters<typeof POST>[0]
const SESSION = '00000000-0000-4000-8000-000000000007'
const post = (user: { id: string } | null, body: unknown) =>
  POST({
    locals: { user },
    request: new Request('http://x/api/assistant/conversation/compact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  } as unknown as Ev)

describe('POST /api/assistant/conversation/compact (wish e4b3ffab, the same effect as assistant.conversation_compact)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.mockResolvedValue('member')
  })

  it('refuses anonymous callers with 401', async () => {
    expect((await post(null, { sessionId: SESSION })).status).toBe(401)
    expect(compactMock).not.toHaveBeenCalled()
  })

  it('compacts the member’s own chat and returns the outcome', async () => {
    compactMock.mockResolvedValue({ ok: true, outcome: 'compacted' })
    const res = await post({ id: 'u1' }, { sessionId: SESSION })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ outcome: 'compacted' })
    expect(compactMock).toHaveBeenCalledWith('u1', SESSION)
  })

  it('refuses a malformed session id (400) and passes the source’s refusal on', async () => {
    expect((await post({ id: 'u1' }, { sessionId: 'x' })).status).toBe(400)
    compactMock.mockResolvedValue({ ok: false, status: 403, error: 'Only the member who had this conversation can compact it.' })
    expect((await post({ id: 'u1' }, { sessionId: SESSION })).status).toBe(403)
  })
})
