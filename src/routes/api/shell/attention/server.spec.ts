import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { _deps, GET } from './+server'

const run = vi.fn()
const event = (user: { id: string } | null) => ({ locals: { user }, url: new URL('http://x/api/shell/attention') })

describe('GET /api/shell/attention (a client of shell.attention)', () => {
  beforeEach(() => {
    run.mockReset()
    _deps.run = run as typeof _deps.run
  })

  it('refuses anonymous callers', async () => {
    await expect(GET(event(null) as never)).rejects.toMatchObject({ status: 401 })
    expect(run).not.toHaveBeenCalled()
  })

  it('runs the tool as the signed-in person and returns its JSON, never cached by the browser', async () => {
    const view = { counts: [{ module: 'calls', count: 2 }], attention: [{ module: 'website', reasons: [{ kind: 'app_failed', subject: 'shop' }] }], failed: [] }
    run.mockResolvedValue(view)
    const res = (await GET(event({ id: 'u1' }) as never)) as Response
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual(view)
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'shell.attention', {})
  })

  it('a refusal keeps its status and message', async () => {
    run.mockRejectedValueOnce(new KernelError('permission_denied', 'The sidebar belongs to a person: only a person has one.'))
    const res = (await GET(event({ id: 'u1' }) as never)) as Response
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'The sidebar belongs to a person: only a person has one.' })
  })
})
