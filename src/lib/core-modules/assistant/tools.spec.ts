import { describe, expect, it } from 'vitest'
import { createAssistantTools, type ConversationsPort } from './tools'

const FOUND = '00000000-0000-4000-8000-0000000000aa'

function setup(member = true) {
  const renames: unknown[] = []
  const compactions: unknown[] = []
  const searches: unknown[] = []
  const message = { id: FOUND, role: 'user' as const, at: '2026-05-01T08:00:00.000Z', text: 'Lena wohnt in Lübeck', shortened: false }
  const port: ConversationsPort = {
    compact: async (userId, sessionId) => {
      compactions.push([userId, sessionId])
      return sessionId === '00000000-0000-4000-8000-000000000007'
        ? { ok: true, outcome: 'compacted' }
        : { ok: false, status: 403, error: 'Only the member who had this conversation can compact it.' }
    },
    access: async () =>
      member ? { ok: true } : { ok: false, error: 'Forbidden: company members only' },
    rename: async (userId, runId, title) => {
      renames.push([userId, runId, title])
      return runId === 7
        ? { ok: true, run: { id: 7, title } }
        : { ok: false, status: 403, error: 'Only its owner can name a conversation.' }
    },
    list: async () => [{ id: 7, title: 'Bakery' }],
    search: async (userId, input) => {
      searches.push([userId, input])
      return { total: 3, hits: [{ ...message, sessionId: 's-7', personId: 'u2', before: null, after: null }] }
    },
    names: async (_userId, ids) => new Map(ids.map((id) => [id, id === 'u2' ? 'Ben' : 'Mia'])),
    around: async (id) => (id === message.id ? { sessionId: 's-7', personId: 'u1', messages: [message] } : null),
    entries: async (_userId, ids) => new Map(ids.map((id) => [id, { runId: 7, title: 'Bakery' }])),
    isOwnChat: async (_userId, conversation) => conversation.sessionId === 's-own',
    get: async (_userId, runId, colleagues) =>
      runId === 7 || (runId === 9 && colleagues)
        ? {
            ok: true,
            conversation: { run_id: 7, sessionId: 's-7', turns: [{ role: 'user', content: 'hi' }] },
          }
        : {
            ok: false,
            status: 403,
            error: 'Only the member who had this conversation can open it as a chat.',
          },
  }
  const tools = createAssistantTools({ port: async () => port })
  const byName = (n: string) => tools.find((t) => t.name === n)!
  return {
    tool: byName('assistant.conversation_rename'),
    list: byName('assistant.conversation_list'),
    get: byName('assistant.conversation_get'),
    compact: byName('assistant.conversation_compact'),
    search: byName('assistant.conversation_search'),
    searches,
    renames,
    compactions,
  }
}

const me = { principal: { id: 'u1', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }

describe('assistant.conversation_rename', () => {
  it('renames my own conversation through the runs source, title trimmed', async () => {
    const { tool, renames } = setup()
    expect(tool).toMatchObject({
      name: 'assistant.conversation_rename',
      auditClass: 'mutate',
      approvalRisk: 'internal',
    })
    expect(await tool.handler(me, { run_id: 7, title: '  Q4 plan ' })).toEqual({
      run: { id: 7, title: 'Q4 plan' },
    })
    expect(renames).toEqual([['u1', 7, 'Q4 plan']])
  })

  it('refuses someone else’s run, a non-member, an empty title and a call as no person', async () => {
    await expect(setup().tool.handler(me, { run_id: 8, title: 'x' })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    await expect(setup(false).tool.handler(me, { run_id: 7, title: 'x' })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    await expect(setup().tool.handler(me, { run_id: 7, title: '   ' })).rejects.toThrow(
      /needs a name/,
    )
    const agent = {
      principal: { id: 'a', kind: 'agent' as const, roles: ['agent'] },
      requestId: 'r',
    }
    await expect(setup().tool.handler(agent, { run_id: 7, title: 'x' })).rejects.toMatchObject({
      code: 'no_person',
    })
  })
})

describe('assistant.conversation_list / conversation_get (wish b1790492: the History read, for ee and the agent too)', () => {
  it('lists the conversations and reads my own chat back as its transcript', async () => {
    const { list, get } = setup()
    expect(list).toMatchObject({ auditClass: 'read' })
    expect(await list.handler(me, {})).toEqual({ runs: [{ id: 7, title: 'Bakery' }] })
    expect(await get.handler(me, { run_id: 7 })).toEqual({
      run_id: 7,
      sessionId: 's-7',
      turns: [{ role: 'user', content: 'hi' }],
    })
  })

  it('a colleague’s chat is read by a member, not where outsiders may read along', async () => {
    await expect(setup().get.handler(me, { run_id: 9 })).resolves.toBeTruthy()
    const group = { ...me, principal: { ...me.principal, via: 'brain' as const, agentId: 'orchestrator' }, conversation: { agentId: 'orchestrator', sessionId: 'telegram-group:u1' } }
    await expect(setup().get.handler(group, { run_id: 9 })).rejects.toMatchObject({ code: 'permission_denied' })
  })

  it("refuses what is no chat and a non-member", async () => {
    await expect(setup().get.handler(me, { run_id: 8 })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    await expect(setup(false).list.handler(me, {})).rejects.toMatchObject({
      code: 'permission_denied',
    })
  })
})

describe('assistant.conversation_search', () => {
  it('finds messages with their chat, and says where the next page starts', async () => {
    const { search, searches } = setup()
    expect(search.auditClass).toBe('read')
    expect(await search.handler(me, { query: ' Lena ', from: '2026-05-01', limit: 1 })).toMatchObject({
      total: 3,
      hits: [{ id: FOUND, text: 'Lena wohnt in Lübeck', session_id: null, yours: false, person: 'Ben', run_id: 7, title: 'Bakery' }],
      next_offset: 1,
    })
    expect(searches).toEqual([['u1', { query: 'Lena', from: '2026-05-01', order: 'relevance', limit: 1, offset: 0, whose: 'everyone' }]])
  })

  it('reads around a hit; an unknown message is refused', async () => {
    const { search } = setup()
    expect(await search.handler(me, { around: FOUND })).toMatchObject({ yours: true, session_id: 's-7', run_id: 7, messages: [{ id: FOUND }] })
    await expect(search.handler(me, { around: '00000000-0000-4000-8000-0000000000bb' })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('needs something to look for, a real range, and around alone', () => {
    const { search } = setup()
    for (const bad of [{}, { limit: 5 }, { from: '2026-05-02', to: '2026-05-01' }, { around: FOUND, query: 'x' }]) {
      expect(search.inputSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('the brain searches only from the person’s own chat: not from a group, a background run or a module', async () => {
    const { search, searches } = setup()
    const brain = { ...me, principal: { ...me.principal, via: 'brain' as const, agentId: 'orchestrator' } }
    const from = (sessionId: string) => ({ ...brain, conversation: { agentId: 'orchestrator', sessionId } })
    const inModule = { ...me, principal: { ...me.principal, via: 'module' as const, moduleId: 'hello' } }
    for (const ctx of [brain, from('telegram-group:u1'), inModule]) {
      await expect(search.handler(ctx, { query: 'Lena' })).rejects.toMatchObject({ code: 'permission_denied' })
    }
    expect(searches).toEqual([])
    await expect(search.handler(from('s-own'), { query: 'Lena' })).resolves.toMatchObject({ total: 3 })
  })
})

describe('assistant.conversation_compact (wish e4b3ffab: the Compact action, for ee and the agent too)', () => {
  const mine = '00000000-0000-4000-8000-000000000007'
  it('compacts my own chat by its session id and says how it went', async () => {
    const { compact, compactions } = setup()
    expect(compact).toMatchObject({ auditClass: 'mutate', approvalRisk: 'internal' })
    expect(await compact.handler(me, { session_id: mine })).toEqual({ outcome: 'compacted' })
    expect(compactions).toEqual([['u1', mine]])
  })

  it("refuses someone else's chat, a non-member, a malformed id and a call as no person", async () => {
    await expect(
      setup().compact.handler(me, { session_id: '00000000-0000-4000-8000-000000000008' }),
    ).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(setup(false).compact.handler(me, { session_id: mine })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    await expect(setup().compact.handler(me, { session_id: 'nope' })).rejects.toThrow()
    const agent = { principal: { id: 'a', kind: 'agent' as const, roles: ['agent'] }, requestId: 'r' }
    await expect(setup().compact.handler(agent, { session_id: mine })).rejects.toMatchObject({
      code: 'no_person',
    })
  })
})
