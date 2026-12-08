import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ role: 'owner' as string | null, plan: {} as object | null, buy: vi.fn(), refresh: vi.fn(), current: vi.fn() }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: async () => h.role, isAdminRole: (r: string) => r === 'owner' || r === 'admin' }))
vi.mock('$lib/server/plan', () => ({ currentPlan: () => h.plan }))
vi.mock('$lib/server/ai-credit', () => ({ aiCredit: { buy: h.buy, refresh: h.refresh, current: h.current } }))
const { GET, POST } = await import('./+server')

const id = '7f1c0c1e-6d0f-4a68-9d4e-0a2b3c4d5e6f'
const post = (body: unknown, user: object | null = { id: 'u1', email: 'o@acme.test' }) =>
  POST({ locals: { user }, request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) } as never) as Promise<Response>

beforeEach(() => {
  h.role = 'owner'
  h.plan = {}
  h.buy.mockReset().mockResolvedValue({ state: 'paid' })
  h.refresh.mockReset()
  h.current.mockReset().mockResolvedValue({ leftEur: 3 })
})

describe('/api/ai-credit', () => {
  it('only the owner buys, in their own name', async () => {
    expect((await post({ euros: 10, requestId: id })).status).toBe(200)
    expect(h.buy).toHaveBeenCalledWith({ euros: 10, requestId: id, confirmedBy: 'o@acme.test' })
    h.buy.mockClear()
    h.role = 'admin'
    expect((await post({ euros: 10, requestId: id })).status).toBe(403)
    expect((await post({ euros: 10, requestId: id }, null)).status).toBe(401)
    expect(h.buy).not.toHaveBeenCalled()
  })
  it('nothing is bought without a plan, an amount or an order id', async () => {
    for (const body of [{}, { euros: 10 }, { euros: 2.5, requestId: id }, { euros: 10, requestId: id, confirmedBy: 'x@y.test' }]) expect((await post(body)).status).toBe(400)
    h.plan = null
    expect((await post({ euros: 10, requestId: id })).status).toBe(400)
    expect(h.buy).not.toHaveBeenCalled()
  })
  it('owner and admins read it, asked from the hosting now', async () => {
    h.role = 'admin'
    expect(await ((await GET({ locals: { user: { id: 'u1' } } } as never)) as Response).json()).toEqual({ credit: { leftEur: 3 } })
    expect(h.refresh).toHaveBeenCalledOnce()
    h.role = 'member'
    expect(((await GET({ locals: { user: { id: 'u1' } } } as never)) as Response).status).toBe(403)
  })
})
