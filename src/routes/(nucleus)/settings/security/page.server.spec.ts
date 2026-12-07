import { beforeEach, describe, expect, it, vi } from 'vitest'

const { role } = vi.hoisted(() => ({ role: vi.fn(async () => 'admin') }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: role }))

import { KernelError } from '$lib/kernel/errors'
import { _securityDeps, actions, load } from './+page.server'

const run = vi.fn()
const event = (form: Record<string, string> = {}) =>
  ({ locals: { user: { id: 'ana' } }, request: new Request('http://x/', { method: 'POST', body: new URLSearchParams(form) }) }) as never

beforeEach(() => {
  run.mockReset().mockResolvedValue({})
  role.mockResolvedValue('admin')
  _securityDeps.run = run as never
})

describe('Settings → Security', () => {
  it('is a client of the security tools, as the person', async () => {
    await load(event())
    await actions.check!(event())
    await actions.accept!(event({ check_id: 'keys_admin', note: ' mine ' }))
    await actions.undoAccept!(event({ check_id: 'keys_admin' }))
    expect(run.mock.calls.map(([user, tool, input]) => [user.id, tool, input])).toEqual([
      ['ana', 'security.status', {}],
      ['ana', 'security.check_now', {}],
      ['ana', 'security.accept', { check_id: 'keys_admin', note: 'mine' }],
      ['ana', 'security.undo_accept', { check_id: 'keys_admin' }],
    ])
  })

  it('refuses a member everywhere', async () => {
    role.mockResolvedValue('member')
    await expect(load(event())).rejects.toMatchObject({ status: 403 })
    for (const action of Object.values(actions)) await expect(action(event({ check_id: 'keys_admin', note: 'x' }))).rejects.toMatchObject({ status: 403 })
    expect(run).not.toHaveBeenCalled()
  })

  it('a missing note, a run going on and a finding that is gone are said plainly', async () => {
    expect(await actions.accept!(event({ check_id: 'keys_admin', note: ' ' }))).toMatchObject({ status: 400, data: { checkId: 'keys_admin' } })
    expect(run).not.toHaveBeenCalled()
    run.mockRejectedValueOnce(new KernelError('run_in_progress', 'x'))
    expect(await actions.check!(event())).toMatchObject({ status: 409, data: { checkId: null, error: expect.stringContaining('already running') } })
    run.mockRejectedValueOnce(new KernelError('invalid_input', 'x'))
    expect(await actions.undoAccept!(event({ check_id: 'keys_admin' }))).toMatchObject({ status: 400, data: { error: expect.stringContaining('no longer open') } })
  })
})
