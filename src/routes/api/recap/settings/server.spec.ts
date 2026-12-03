import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { _deps, GET, PUT } from './+server'

type Ev = Parameters<typeof GET>[0]
const ev = (user: { id: string } | null, body?: unknown) =>
  ({
    locals: { user },
    request: new Request('http://x/api/recap/settings', {
      method: body === undefined ? 'GET' : 'PUT',
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  }) as unknown as Ev

describe('/api/recap/settings (the daily recap card): a client of recap.settings_get / .settings_set', () => {
  it('GET runs recap.settings_get as the signed-in person', async () => {
    const run = vi.fn(async () => ({ enabled: true }))
    _deps.run = run as never
    expect(await (await GET(ev({ id: 'u1' }))).json()).toEqual({ enabled: true })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'recap.settings_get', {})
  })

  it('PUT runs recap.settings_set with the body; bad input is a 400, not allowed a 403', async () => {
    const run = vi.fn(async () => ({ enabled: false }))
    _deps.run = run as never
    expect(await (await PUT(ev({ id: 'u1' }, { enabled: false }))).json()).toEqual({ enabled: false })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'recap.settings_set', { enabled: false })
    _deps.run = (async () => {
      throw new KernelError('invalid_input', 'Unknown time zone')
    }) as never
    await expect(PUT(ev({ id: 'u1' }, { companyTimeZone: 'x' }))).rejects.toMatchObject({ status: 400 })
    _deps.run = (async () => {
      throw new KernelError('permission_denied', 'Only the owner or an admin')
    }) as never
    await expect(PUT(ev({ id: 'u1' }, { companyTimeZone: 'Europe/Berlin' }))).rejects.toMatchObject({ status: 403 })
  })

  it('recap switched off for the company: 409 with code module_inactive (the card says so)', async () => {
    _deps.run = (async () => {
      throw new KernelError('module_inactive', 'Module recap is switched off')
    }) as never
    const res = await GET(ev({ id: 'u1' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ code: 'module_inactive', message: 'Module recap is switched off' })
  })

  it('refuses signed-out callers', async () => {
    await expect(GET(ev(null))).rejects.toMatchObject({ status: 401 })
    await expect(PUT(ev(null, { enabled: true }))).rejects.toMatchObject({ status: 401 })
  })
})
