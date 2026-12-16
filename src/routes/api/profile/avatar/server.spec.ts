import { beforeAll, describe, expect, it, vi } from 'vitest'

const { saveAvatar, getProfile } = vi.hoisted(() => ({
  saveAvatar: vi.fn(async () => ({ image: '/api/people/avatar/x', sha256: 'x' })),
  getProfile: vi.fn(async () => ({
    firstName: 'Ada',
    lastName: 'L',
    image: '/api/people/avatar/x',
    complete: true,
  })),
}))
vi.mock('$lib/server/profile/service', () => ({ saveAvatar, getProfile }))

import { testImage } from '$lib/server/profile/test-images'
import { POST } from './+server'

let png256: Uint8Array
beforeAll(async () => {
  png256 = await testImage('png')
})

const call = (init: {
  user?: { id: string } | null
  body?: Uint8Array
  type?: string
  apiKey?: boolean
}) =>
  POST({
    locals: {
      user: init.user === undefined ? { id: 'u1' } : init.user,
      apiKeyAuth: init.apiKey ? { id: 'k', name: 'k' } : undefined,
    },
    request: new Request('http://localhost/api/profile/avatar', {
      method: 'POST',
      headers: init.type ? { 'content-type': init.type } : {},
      body: (init.body ?? png256) as BodyInit,
    }),
  } as never)

describe('POST /api/profile/avatar', () => {
  it('stores a square PNG as WebP and returns the profile (every browser can send PNG, wish 3b8b825f)', async () => {
    const res = await call({ type: 'image/png' })
    expect(res.status).toBe(200)
    expect(saveAvatar).toHaveBeenCalledWith('u1', expect.any(Uint8Array))
    const stored = (saveAvatar.mock.calls[0] as unknown[])[1] as Uint8Array
    expect(Buffer.from(stored.subarray(8, 12)).toString('latin1')).toBe('WEBP')
    expect(await res.json()).toMatchObject({ profile: { image: '/api/people/avatar/x' } })
  })

  it('is for signed-in people only (never an API key)', async () => {
    expect((await call({ user: null, type: 'image/png' })).status).toBe(401)
    expect((await call({ apiKey: true, type: 'image/png' })).status).toBe(401)
  })

  it('refuses other types and unreadable bytes with the reason, storing nothing', async () => {
    saveAvatar.mockClear()
    const gif = await call({ type: 'image/gif' })
    expect(gif.status).toBe(415)
    const fake = await call({ type: 'image/webp', body: new Uint8Array(80).fill(1) })
    expect(fake.status).toBe(400)
    expect(await fake.json()).toEqual({
      error: 'The picture is not a readable image/webp image.',
      agent: expect.objectContaining({
        attempted: 'Uploading your profile picture (POST /api/profile/avatar)',
        input: expect.objectContaining({ contentType: expect.any(String) }),
      }),
    })
    expect(saveAvatar).not.toHaveBeenCalled()
  })

  it('refuses a body over the size limit before reading it', async () => {
    const res = await POST({
      locals: { user: { id: 'u1' } },
      request: new Request('http://localhost/api/profile/avatar', {
        method: 'POST',
        headers: { 'content-type': 'image/png', 'content-length': String(10 * 1024 * 1024) },
        body: png256 as BodyInit,
      }),
    } as never)
    expect(res.status).toBe(413)
  })
})
