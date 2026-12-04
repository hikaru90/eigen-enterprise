import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { TeamQuestionError } from '$lib/server/memory/team-questions/service'

const { calls, holder } = vi.hoisted(() => ({
  calls: [] as Array<{ userId: string; tool: string; input: unknown }>,
  holder: { fail: null as Error | null },
}))

vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: async () => 'member',
  kernelRolesFor: () => ['member'],
}))
vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({
    registry: {
      execute: async (tool: string, input: unknown, ctx: { principal: { id: string } }) => {
        calls.push({ userId: ctx.principal.id, tool, input })
        if (holder.fail) throw holder.fail
        return tool === 'questions.list' ? { questions: [{ id: 'q1' }] } : { id: 'q2' }
      },
    },
  }),
}))

const { GET, POST } = await import('./+server')
const url = 'https://ee.test/api/messages/questions/alex'
const get = (user: { id: string } | null = { id: 'ony' }) =>
  GET({ locals: { user }, params: { personId: 'alex' }, request: new Request(url) } as never)
const post = (body: unknown, user: { id: string } | null = { id: 'ony' }) =>
  POST({
    locals: { user },
    params: { personId: 'alex' },
    request: new Request(url, { method: 'POST', body: JSON.stringify(body) }),
  } as never)

describe('/api/messages/questions/[personId] (the DM’s questions)', () => {
  it('GET runs questions.list with_person, open only, as the person', async () => {
    calls.length = 0
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ questions: [{ id: 'q1' }] })
    expect(calls).toEqual([{ userId: 'ony', tool: 'questions.list', input: { with_person: 'alex', status: 'open' } }])
  })

  it('POST runs questions.ask to that one person', async () => {
    calls.length = 0
    const res = await post({ text: ' Deck ready? ' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ question: { id: 'q2' } })
    expect(calls).toEqual([{ userId: 'ony', tool: 'questions.ask', input: { text: 'Deck ready?', person_ids: ['alex'] } }])
  })

  it('signed out 401, missing text 400, tool refusals keep their status', async () => {
    expect((await get(null)).status).toBe(401)
    expect((await post({})).status).toBe(400)
    holder.fail = new TeamQuestionError('forbidden', 'Only members')
    expect((await get()).status).toBe(403)
    holder.fail = new KernelError('invalid_input', 'bad')
    expect((await post({ text: 'x' })).status).toBe(400)
    holder.fail = null
  })
})
