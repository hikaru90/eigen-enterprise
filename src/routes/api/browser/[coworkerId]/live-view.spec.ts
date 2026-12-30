import { afterEach, describe, expect, it, vi } from 'vitest'
import { SubstrateError } from '$lib/server/ee/client'
import { _deps as frameDeps, GET } from './frame/+server'
import { _deps as inputDeps, POST } from './input/+server'

const browserOp = vi.fn()
for (const deps of [frameDeps, inputDeps]) {
  deps.ee = () => ({ browserOp }) as never
  deps.role = async (id) => (id === 'adm' ? 'admin' : 'member')
  deps.card = async () => ({ accountableHumans: [{ id: 'boss' }] }) as never
}
afterEach(() => browserOp.mockReset())

const event = (userId: string | null, body?: unknown) =>
  ({
    locals: { user: userId ? { id: userId } : null },
    params: { coworkerId: 'cw1' },
    url: new URL('http://x/api/browser/cw1/frame?after=4'),
    request: new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
  }) as never
const typed = { events: [{ type: 'text', text: 'hunter2' }] }

describe('the live view', () => {
  it('is only for an admin or a person the co-worker answers to', async () => {
    await expect(GET(event(null))).rejects.toMatchObject({ status: 401 })
    await expect(GET(event('someone'))).rejects.toMatchObject({ status: 403 })
    await expect(POST(event('someone', typed))).rejects.toMatchObject({ status: 403 })
    expect(browserOp).not.toHaveBeenCalled()
    browserOp.mockResolvedValue({ seq: 5, image: 'x', url: 'https://a.example/', controlledBy: null })
    for (const id of ['adm', 'boss']) expect((await GET(event(id))).status).toBe(200)
    expect(browserOp).toHaveBeenLastCalledWith('cw1', 'frame', { person: 'boss', after: 4 })
  })

  it('shows no picture while another person has control, nor of a closed browser; none is cached', async () => {
    browserOp.mockRejectedValueOnce(new SubstrateError(409, 'held', 'urn:ee:browser_held'))
    const res = await GET(event('adm'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ state: 'held' })
    browserOp.mockRejectedValueOnce(new SubstrateError(409, 'closed', 'urn:ee:browser_no_page'))
    expect(await (await GET(event('adm'))).json()).toEqual({ state: 'closed' })
  })

  it('what is typed goes to ee as the person asking, and into no error or log', async () => {
    const log = vi.spyOn(console, 'error')
    browserOp.mockResolvedValueOnce({ ok: true })
    await POST(event('boss', typed))
    expect(browserOp).toHaveBeenCalledWith('cw1', 'input', { person: 'boss', events: typed.events })
    browserOp.mockRejectedValueOnce(new Error('broke on hunter2'))
    const err = await POST(event('boss', typed)).catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 502 })
    expect(JSON.stringify(err)).not.toContain('hunter2')
    expect(log).not.toHaveBeenCalled()
  })
})
