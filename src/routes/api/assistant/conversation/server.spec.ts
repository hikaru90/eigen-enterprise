import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, providerReadyMock, loadConversationMock, loadApprovalStatusesMock } = vi.hoisted(
  () => ({
    roleMock: vi.fn(async (): Promise<string | null> => 'owner'),
    providerReadyMock: vi.fn(async () => true),
    loadConversationMock: vi.fn(async () => ({
      sessionId: null as string | null,
      messages: [] as unknown[],
    })),
    loadApprovalStatusesMock: vi.fn(async () => ({})),
  }),
)
const { sessionOfMock, loadSessionMock, accessMock } = vi.hoisted(() => ({
  sessionOfMock: vi.fn(async (): Promise<unknown> => ({ ok: true, sessionId: 's-old' })),
  loadSessionMock: vi.fn(async () => ({ sessionId: 's-old', messages: [] as unknown[] })),
  accessMock: vi.fn(async (): Promise<unknown> => ({ ok: true, userId: 'u1' })),
}))
vi.mock('$lib/server/agent-runs/access', () => ({ runViewAccess: accessMock }))
vi.mock('$lib/server/agent-runs/source', () => ({
  agentRunsSource: () => ({ chatSessionOf: sessionOfMock }),
}))

vi.mock('$lib/server/db', () => ({ getDb: () => ({}) }))
vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: roleMock,
  isAdminRole: (r: string | null) => r === 'owner' || r === 'admin',
}))
vi.mock('$lib/server/llm/provider-ready', () => ({ isCompanyProviderReady: providerReadyMock }))
vi.mock('$lib/server/chat/current-conversation', () => ({
  loadCurrentConversation: loadConversationMock,
  loadConversationOfSession: loadSessionMock,
  loadApprovalStatuses: loadApprovalStatusesMock,
  loadPendingApprovalsByTool: async () => ({}),
  ownsChatSession: ownsSessionMock,
}))
const { ownsSessionMock } = vi.hoisted(() => ({ ownsSessionMock: vi.fn(async () => true) }))

import { runningChatTurns } from '$lib/server/assistant/running-turns'
import { GET } from './+server'

/** Stand-in for event.fetch against GET /api/approvals/mode. */
function modeFetch(res: { ok: boolean; body?: unknown }) {
  return vi.fn(async () => ({ ok: res.ok, status: res.ok ? 200 : 404, json: async () => res.body }))
}

async function call(
  user: { id: string } | null,
  fetch = modeFetch({ ok: true, body: { mode: 'ask' } }),
  search = '',
) {
  const url = new URL(`http://x/api/assistant/conversation${search}`)
  const res = (await GET({ locals: { user }, fetch, url } as never)) as Response
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, fetch }
}

describe('GET /api/assistant/conversation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.mockResolvedValue('owner')
    providerReadyMock.mockResolvedValue(true)
    loadConversationMock.mockResolvedValue({ sessionId: null, messages: [] })
  })

  it('refuses anonymous callers', async () => {
    const { status } = await call(null)
    expect(status).toBe(401)
    expect(loadConversationMock).not.toHaveBeenCalled()
  })

  it('restores the saved conversation so the chat survives navigation and reloads', async () => {
    loadConversationMock.mockResolvedValue({
      sessionId: 's-1',
      messages: [
        { role: 'assistant', content: 'Welcome — your website next?', metadata: null },
        { role: 'user', content: 'yes', metadata: null },
      ],
    })
    const { status, body } = await call({ id: 'u1' })
    expect(status).toBe(200)
    expect(loadConversationMock).toHaveBeenCalledWith(expect.anything(), 'u1')
    expect(body).toMatchObject({
      sessionId: 's-1',
      turns: [
        { role: 'assistant', content: 'Welcome — your website next?' },
        { role: 'user', content: 'yes' },
      ],
      providerReady: true,
    })
  })

  it('starts empty when the member has no saved conversation', async () => {
    const { body } = await call({ id: 'u1' })
    expect(body).toMatchObject({ sessionId: null, turns: [] })
  })

  it('says when no AI provider works, so the panel can point at the setup', async () => {
    providerReadyMock.mockResolvedValue(false)
    expect((await call({ id: 'u1' })).body).toMatchObject({ providerReady: false })
  })

  it('restores approval cards with their current kernel status', async () => {
    loadConversationMock.mockResolvedValue({
      sessionId: 's-1',
      messages: [
        {
          role: 'assistant',
          content: '',
          metadata: {
            variant: 'approval_required',
            tool: 'website.publish_page',
            approvalId: 'apr-1',
          },
        },
      ],
    })
    loadApprovalStatusesMock.mockResolvedValueOnce({ 'apr-1': 'pending' })
    const { body } = await call({ id: 'u1' })
    expect(loadApprovalStatusesMock).toHaveBeenCalledWith(expect.anything(), ['apr-1'])
    expect(body).toMatchObject({
      turns: [
        { role: 'approval', tool: 'website.publish_page', approvalId: 'apr-1', status: 'pending' },
      ],
    })
  })

  it('loads the approval mode for the owner/admin only', async () => {
    const owner = await call({ id: 'u1' }, modeFetch({ ok: true, body: { mode: 'reasonable' } }))
    expect(owner.fetch).toHaveBeenCalledWith('/api/approvals/mode')
    expect(owner.body).toMatchObject({
      isAdmin: true,
      approvalMode: { status: 'ok', mode: 'reasonable' },
    })

    roleMock.mockResolvedValue('member')
    const member = await call({ id: 'u2' })
    expect(member.fetch).not.toHaveBeenCalled()
    expect(member.body).toMatchObject({ isAdmin: false, approvalMode: null })
  })

  it('says so when the approval mode cannot be loaded — never a silent default', async () => {
    for (const fetch of [
      modeFetch({ ok: false }),
      modeFetch({ ok: true, body: { mode: 'yolo' } }),
    ]) {
      expect((await call({ id: 'u1' }, fetch)).body).toMatchObject({
        approvalMode: { status: 'unavailable' },
      })
    }
  })

  it('opens one of my past chats from History as the chat itself (wish b1790492)', async () => {
    loadSessionMock.mockResolvedValueOnce({
      sessionId: 's-old',
      messages: [{ role: 'user', content: 'the bakery site', metadata: null }],
    })
    const { status, body } = await call({ id: 'u1' }, undefined, '?run=7')
    expect(status).toBe(200)
    expect(sessionOfMock).toHaveBeenCalledWith('u1', 7)
    expect(loadSessionMock).toHaveBeenCalledWith(expect.anything(), 'u1', 's-old')
    expect(loadConversationMock).not.toHaveBeenCalled()
    expect(body).toMatchObject({
      sessionId: 's-old',
      turns: [{ role: 'user', content: 'the bakery site' }],
    })
  })

  it('reopens my chat by its session after a reload or a page change (wish d7d763fb)', async () => {
    const id = '0b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e'
    loadSessionMock.mockResolvedValueOnce({
      sessionId: id,
      messages: [{ role: 'user', content: 'go on', metadata: null }],
    })
    const { status, body } = await call({ id: 'u1' }, undefined, `?session=${id}`)
    expect(status).toBe(200)
    expect(ownsSessionMock).toHaveBeenCalledWith(expect.anything(), 'u1', id)
    expect(loadSessionMock).toHaveBeenCalledWith(expect.anything(), 'u1', id)
    expect(body).toMatchObject({ sessionId: id, turns: [{ role: 'user', content: 'go on' }] })
  })

  it('refuses a session that is not mine, or no session id at all', async () => {
    ownsSessionMock.mockResolvedValueOnce(false)
    const id = '0b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e'
    expect((await call({ id: 'u1' }, undefined, `?session=${id}`)).status).toBe(404)
    expect((await call({ id: 'u1' }, undefined, '?session=nope')).status).toBe(400)
    expect(loadSessionMock).not.toHaveBeenCalled()
  })

  it('a chat still answering says so, with its steps so far (wish 7cab338c)', async () => {
    loadConversationMock.mockResolvedValue({
      sessionId: 's-1',
      messages: [{ id: 'm1', role: 'user', content: 'list my files', metadata: null }],
    })
    const steps = [
      {
        content: 'all',
        metadata: { variant: 'tool_preview', tool: 'drive.list', stepId: 'x', status: 'running' },
      },
    ]
    const end = runningChatTurns.start({ sessionId: 's-1', userId: 'u1', steps })
    try {
      const { body } = await call({ id: 'u1' })
      expect(body).toMatchObject({
        running: true,
        turns: [
          { role: 'user', content: 'list my files' },
          { role: 'tool_preview', tool: 'drive.list' },
        ],
      })
    } finally {
      end()
    }
    expect((await call({ id: 'u1' })).body).toMatchObject({ running: false })
  })

  it("refuses someone else's run, a bad id and a non-member", async () => {
    sessionOfMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: 'Only the member who had this conversation can open it as a chat.',
    })
    expect((await call({ id: 'u1' }, undefined, '?run=8')).status).toBe(403)
    expect((await call({ id: 'u1' }, undefined, '?run=abc')).status).toBe(400)
    accessMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: 'Forbidden: company members only',
    })
    expect((await call({ id: 'u1' }, undefined, '?run=7')).status).toBe(403)
    expect(loadSessionMock).not.toHaveBeenCalled()
  })
})
