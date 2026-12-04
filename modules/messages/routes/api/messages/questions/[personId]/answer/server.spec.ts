import { describe, expect, it, vi } from 'vitest'

const { calls } = vi.hoisted(() => ({ calls: [] as Array<{ userId: string; tool: string; input: unknown }> }))

vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: async () => 'member',
  kernelRolesFor: () => ['member'],
}))
vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({
    registry: {
      execute: async (tool: string, input: unknown, ctx: { principal: { id: string } }) => {
        calls.push({ userId: ctx.principal.id, tool, input })
        return { id: 'q1' }
      },
    },
  }),
}))

const { POST } = await import('./+server')
const url = 'https://ee.test/api/messages/questions/alex/answer'
const post = (body: unknown, user: { id: string } | null = { id: 'ony' }) =>
  POST({
    locals: { user },
    params: { personId: 'alex' },
    request: new Request(url, { method: 'POST', body: JSON.stringify(body) }),
  } as never)

describe('/api/messages/questions/[personId]/answer (answer inside the DM)', () => {
  it('runs questions.answer as the person', async () => {
    calls.length = 0
    const res = await post({ question_id: 'q1', text: ' Yes, Friday. ' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ question: { id: 'q1' } })
    expect(calls).toEqual([{ userId: 'ony', tool: 'questions.answer', input: { question_id: 'q1', text: 'Yes, Friday.' } }])
  })

  it('refuses an empty answer or a missing question id', async () => {
    calls.length = 0
    expect((await post({ question_id: 'q1', text: '  ' })).status).toBe(400)
    expect((await post({ text: 'x' })).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('needs a signed-in person', async () => {
    expect((await post({ question_id: 'q1', text: 'x' }, null)).status).toBe(401)
  })
})
