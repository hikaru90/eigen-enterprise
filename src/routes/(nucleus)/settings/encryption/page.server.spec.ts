import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock } = vi.hoisted(() => ({ roleMock: vi.fn(async (): Promise<string | null> => 'owner') }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))

import { EeClient, type EeTransport } from '$lib/server/ee/client'
import { _encryptionDeps, actions, load } from './+page.server'

const CODE = 'EEV1-7K2M-QX4D-9TRB-0WZH-5NCV-E8PJ-3GYA-6SF1'
function ee(status: number, data: unknown) {
  const calls: unknown[] = []
  const t: EeTransport = async (m, p, b) => {
    calls.push([m, p, b])
    return { status, data }
  }
  _encryptionDeps.client = () => new EeClient(t)
  return calls
}
const ev = (form: Record<string, string> = {}) =>
  ({ locals: { user: { id: 'u1' } }, request: new Request('http://x/', { method: 'POST', body: new URLSearchParams(form) }) }) as never

describe('Settings → Encryption', () => {
  beforeEach(() => roleMock.mockResolvedValue('owner'))

  it('is the owner’s alone: an admin gets neither the page nor a code', async () => {
    roleMock.mockResolvedValue('admin')
    const calls = ee(200, {})
    await expect(load(ev())).rejects.toMatchObject({ status: 403 })
    await expect(actions['recovery']!(ev())).rejects.toMatchObject({ status: 403 })
    expect(calls).toEqual([])
  })

  it('starts the move as the person who clicked', async () => {
    const calls = ee(202, { job: { id: 'j' } })
    expect(await actions['encrypt']!(ev({ recoveryCode: CODE }))).toMatchObject({ ok: true, job: { id: 'j' } })
    expect(calls).toEqual([['POST', '/v1/volume/encrypt', { recoveryCode: CODE, author: 'human:u1' }]])
  })

  it('a refusal says why and never repeats the code', async () => {
    ee(409, { title: 'the last backup is older than a day', detail: 'the last backup is older than a day' })
    const r = await actions['encrypt']!(ev({ recoveryCode: CODE }))
    expect(r).toMatchObject({ status: 409 })
    expect(JSON.stringify(r)).toContain('older than a day')
    expect(JSON.stringify(r)).not.toContain(CODE)
  })
})
