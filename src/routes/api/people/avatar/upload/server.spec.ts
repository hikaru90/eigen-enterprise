import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, putMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<string | null> => 'admin'),
  putMock: vi.fn(async () => ({ sha256: 'a'.repeat(64), size: 64 })),
}))

vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
vi.mock('$lib/server/profile/avatar', async () => {
  const actual = await vi.importActual<typeof import('$lib/server/profile/avatar')>('$lib/server/profile/avatar')
  return {
    ...actual,
    avatarBlobs: () => ({ put: putMock, has: vi.fn(), get: vi.fn() }),
  }
})

import { testImage } from '$lib/server/profile/test-images'
import { POST } from './+server'

let png256: Uint8Array
let pngRect: Uint8Array
beforeAll(async () => {
  png256 = await testImage('png')
  pngRect = await testImage('png', 256, 128)
})

const call = (init: {
  user?: { id: string } | null
  body?: Uint8Array
  type?: string
  apiKey?: boolean
  contentLength?: number
}) =>
  POST({
    locals: {
      user: init.user === undefined ? { id: 'admin-1' } : init.user,
      apiKeyAuth: init.apiKey ? { id: 'k', name: 'k' } : undefined,
    },
    request: new Request('http://localhost/api/people/avatar/upload', {
      method: 'POST',
      headers: {
        ...(init.type ? { 'content-type': init.type } : {}),
        ...(init.contentLength === undefined ? {} : { 'content-length': String(init.contentLength) }),
      },
      body: (init.body ?? png256) as BodyInit,
    }),
  } as never)

beforeEach(() => {
  roleMock.mockReset()
  roleMock.mockResolvedValue('admin')
  putMock.mockClear()
})

describe('POST /api/people/avatar/upload', () => {
  it('stores a valid square PNG as WebP in the avatar blob store and returns sha256 + image URL', async () => {
    const res = await call({ type: 'image/png' })
    expect(res.status).toBe(200)
    expect(putMock).toHaveBeenCalledWith(expect.any(Uint8Array))
    const sha = 'a'.repeat(64)
    expect(await res.json()).toEqual({ sha256: sha, image: `/api/people/avatar/${sha}` })
  })

  it('requires a signed-in non-API-key user (401) and coworkers.manage capability (403)', async () => {
    expect((await call({ user: null, type: 'image/png' })).status).toBe(401)
    expect((await call({ apiKey: true, type: 'image/png' })).status).toBe(401)

    roleMock.mockResolvedValue('member')
    await expect(call({ type: 'image/png' })).rejects.toMatchObject({ status: 403 })
    expect(putMock).not.toHaveBeenCalled()
  })

  it('refuses other content types, invalid bytes, and non-square images without storing', async () => {
    expect((await call({ type: 'image/gif' })).status).toBe(415)

    const fake = await call({ type: 'image/webp', body: new Uint8Array(80).fill(1) })
    expect(fake.status).toBe(400)
    expect(await fake.json()).toMatchObject({
      error: 'The picture is not a readable image/webp image.',
      agent: expect.objectContaining({
        attempted: 'Uploading an AI co-worker avatar (POST /api/people/avatar/upload)',
      }),
    })

    const rect = await call({ type: 'image/png', body: pngRect })
    expect(rect.status).toBe(400)
    expect(putMock).not.toHaveBeenCalled()
  })

  it('refuses oversized payloads before reading the body', async () => {
    const res = await call({ type: 'image/png', contentLength: 10 * 1024 * 1024 })
    expect(res.status).toBe(413)
    expect(putMock).not.toHaveBeenCalled()
  })
})
