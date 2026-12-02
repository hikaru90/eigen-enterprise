import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { GET, POST, _lightningDeps } from './+server'

type Ev = Parameters<typeof GET>[0]
const ev = (user: { id: string } | null, body?: unknown) =>
  ({ locals: { user }, request: new Request('http://x/api/memory/lightning', { method: 'POST', body: JSON.stringify(body ?? {}) }) }) as unknown as Ev

describe('/api/memory/lightning', () => {
  it('reads the card through memory.lightning_next as the person', async () => {
    const run = vi.fn(async () => ({ state: 'clear' }))
    _lightningDeps.run = run as never
    const res = await GET(ev({ id: 'u1' }))
    expect(await res.json()).toEqual({ state: 'clear' })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'memory.lightning_next', {})
  })

  it('answers through memory.lightning_answer', async () => {
    const run = vi.fn(async () => ({ state: 'limit' }))
    _lightningDeps.run = run as never
    const res = await POST(ev({ id: 'u1' }, { cardId: 'c1', answer: 'done' }))
    expect(res.status).toBe(200)
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'memory.lightning_answer', { card_id: 'c1', answer: 'done' })
  })

  it('maps a double tap to 409 and a failed deck to 502', async () => {
    _lightningDeps.run = vi.fn(async () => {
      throw new KernelError('data_conflict', 'already answered')
    }) as never
    expect((await POST(ev({ id: 'u1' }, { cardId: 'c1', answer: 'done' }))).status).toBe(409)
    _lightningDeps.run = vi.fn(async () => {
      throw new Error('deck breach')
    }) as never
    const res = await GET(ev({ id: 'u1' }))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toContain('Try again')
  })

  it('refuses a body without cardId and answer, and anonymous callers', async () => {
    expect((await POST(ev({ id: 'u1' }, { cardId: 'c1' }))).status).toBe(400)
    await expect(GET(ev(null))).rejects.toMatchObject({ status: 401 })
  })
})
