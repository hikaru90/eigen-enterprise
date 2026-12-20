import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { _deps, GET } from './+server'

const run = vi.fn()
const event = (user: { id: string } | null, query: string) => ({ locals: { user }, url: new URL(`http://x/api/dashboard/greeting${query}`) })

describe('GET /api/dashboard/greeting (a client of dashboard.greeting)', () => {
  beforeEach(() => {
    run.mockReset()
    _deps.run = run as typeof _deps.run
  })

  it('refuses anonymous callers', async () => {
    await expect(GET(event(null, '?part=morning&day=2026-12-20') as never)).rejects.toMatchObject({ status: 401 })
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['', '?part=morning', '?part=night&day=2026-12-20', '?part=morning&day=20.12.2026'])('400 on bad input %s', async (q) => {
    const res = (await GET(event({ id: 'u1' }, q) as never)) as Response
    expect(res.status).toBe(400)
    expect(run).not.toHaveBeenCalled()
  })

  it('runs the tool as the signed-in person and returns its JSON, never cached by the browser', async () => {
    run.mockResolvedValue({ status: 'written', line: 'Two projects move.', writtenAt: '2026-12-20T08:00:00.000Z' })
    const res = (await GET(event({ id: 'u1' }, '?part=morning&day=2026-12-20') as never)) as Response
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ status: 'written', line: 'Two projects move.', writtenAt: '2026-12-20T08:00:00.000Z' })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'dashboard.greeting', { part: 'morning', day: '2026-12-20' })
  })

  it('no_ai passes through as 200', async () => {
    run.mockResolvedValue({ status: 'no_ai' })
    const res = (await GET(event({ id: 'u1' }, '?part=evening&day=2026-12-20') as never)) as Response
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'no_ai' })
  })

  it('a KernelError keeps its message: a refusal its status, the AI failing to write 502', async () => {
    run.mockRejectedValueOnce(new KernelError('invalid_input', 'day 2027-01-05 is not today'))
    const refused = (await GET(event({ id: 'u1' }, '?part=morning&day=2026-12-20') as never)) as Response
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'day 2027-01-05 is not today' })

    run.mockRejectedValueOnce(new KernelError('invalid_output', 'The AI could not write the greeting line right now. Try again later.'))
    const failed = (await GET(event({ id: 'u1' }, '?part=morning&day=2026-12-20') as never)) as Response
    expect(failed.status).toBe(502)
    expect(await failed.json()).toEqual({ error: 'The AI could not write the greeting line right now. Try again later.' })
  })
})
