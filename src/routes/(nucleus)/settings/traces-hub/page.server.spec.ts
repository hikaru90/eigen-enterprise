import { describe, expect, it, vi } from 'vitest'

const { active, execute } = vi.hoisted(() => ({
  active: { on: false },
  execute: vi.fn(async (_tool: string, input: { group_by: string; days: number }) => ({
    from_day: '2026-10-23',
    to_day: '2026-11-21',
    rows: [{ key: 'memory.list_tasks', spans: 3, errors: 1, errorRate: 0.3333, installs: 2, p50Ms: 10, p95Ms: 40, tokensIn: 0, tokensOut: 0, costUsd: 0, input }],
  })),
}))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: async () => 'owner' }))
vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({ activations: { get: async (id: string) => id === 'trace-hub' && active.on }, registry: { execute } }),
}))

import { load } from './+page.server'

const ev = (search = '') => ({ locals: { user: { id: 'u1' } }, url: new URL(`http://x/settings/traces-hub${search}`) })

describe('the product signals hub page (plan/traces-phone-home.md T4)', () => {
  it('is a 404 where the trace-hub module is off', async () => {
    active.on = false
    await expect(load(ev() as never)).rejects.toMatchObject({ status: 404 })
    expect(execute).not.toHaveBeenCalled()
  })

  it('shows error rate and p95 grouped by the chosen dimension (tool by default), through trace_hub.stats as the member', async () => {
    active.on = true
    const data = (await load(ev('?by=model') as never)) as { groupBy: string; rows: unknown[]; from_day: string }
    expect(data.groupBy).toBe('model')
    expect(execute).toHaveBeenCalledWith('trace_hub.stats', { group_by: 'model', days: 30 }, expect.objectContaining({ principal: expect.objectContaining({ id: 'u1', kind: 'human' }) }))
    expect(data.rows).toHaveLength(1)
    expect(data.from_day).toBe('2026-10-23')
    expect(((await load(ev('?by=nonsense') as never)) as { groupBy: string }).groupBy).toBe('tool')
  })
})
