import { describe, expect, it } from 'vitest'
import { createAssistantTools, type ConversationsPort } from './tools'

function setup(member = true) {
  const renames: unknown[] = []
  const port: ConversationsPort = {
    access: async () =>
      member ? { ok: true } : { ok: false, error: 'Forbidden: company members only' },
    rename: async (userId, runId, title) => {
      renames.push([userId, runId, title])
      return runId === 7
        ? { ok: true, run: { id: 7, title } }
        : { ok: false, status: 403, error: 'Only its owner can name a conversation.' }
    },
    list: async () => [{ id: 7, title: 'Bakery' }],
    get: async (_userId, runId) =>
      runId === 7
        ? {
            ok: true,
            conversation: { run_id: 7, sessionId: 's-7', turns: [{ role: 'user', content: 'hi' }] },
          }
        : {
            ok: false,
            status: 403,
            error: 'Only the member who had this conversation can open it as a chat.',
          },
    getSession: async (_userId, sessionId) =>
      sessionId === '0b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e'
        ? { ok: true, conversation: { sessionId: 's-7', running: true, turns: [] } }
        : { ok: false, status: 404, error: `unknown chat session ${sessionId}` },
  }
  const tools = createAssistantTools({ port: async () => port })
  const byName = (n: string) => tools.find((t) => t.name === n)!
  return {
    tool: byName('assistant.conversation_rename'),
    list: byName('assistant.conversation_list'),
    get: byName('assistant.conversation_get'),
    renames,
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

  it('reads my chat by its session id too, saying whether it still answers (wishes d7d763fb, 7cab338c)', async () => {
    const { get } = setup()
    expect(await get.handler(me, { session_id: '0b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e' })).toEqual({
      sessionId: 's-7',
      running: true,
      turns: [],
    })
    await expect(get.handler(me, { session_id: '1b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(get.handler(me, {})).rejects.toThrow()
    await expect(get.handler(me, { run_id: 7, session_id: '0b9f3c4e-1d2a-4b5c-8d9e-0f1a2b3c4d5e' })).rejects.toThrow()
  })

  it("refuses someone else's chat and a non-member", async () => {
    await expect(setup().get.handler(me, { run_id: 8 })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    await expect(setup(false).list.handler(me, {})).rejects.toMatchObject({
      code: 'permission_denied',
    })
  })
})
