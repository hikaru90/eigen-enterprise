import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { MAX_AVATAR_BYTES, prepareAvatar, resolveAvatarStorageDir } from './avatar'
import { testImage } from './test-images'

describe('prepareAvatar (the upload routes’ limits and the WebP conversion)', () => {
  it('turns a square PNG, JPEG or WebP into the stored WebP (Safari cannot encode WebP itself, wish 3b8b825f)', async () => {
    for (const [format, mime] of [
      ['png', 'image/png'],
      ['jpeg', 'image/jpeg'],
      ['webp', 'image/webp; charset=binary'],
    ] as const) {
      const out = await prepareAvatar(await testImage(format), mime)
      expect(out).toMatchObject({ ok: true, width: 256, height: 256 })
      if (!out.ok) throw new Error(out.error)
      expect((await sharp(out.webp).metadata()).format).toBe('webp')
    }
  })

  it('refuses other types and a type that does not match the bytes, with the reason', async () => {
    expect(await prepareAvatar(await testImage('png'), 'image/gif')).toMatchObject({ ok: false, status: 415 })
    expect(await prepareAvatar(await testImage('png'), null)).toMatchObject({ ok: false, status: 415 })
    expect(await prepareAvatar(await testImage('png'), 'image/jpeg')).toMatchObject({
      ok: false,
      status: 400,
      error: 'The picture was sent as image/jpeg, but its bytes are png.',
    })
  })

  it('refuses empty, oversized, unreadable, non-square, too small and too large pictures', async () => {
    expect(await prepareAvatar(new Uint8Array(0), 'image/png')).toMatchObject({ ok: false, status: 400 })
    expect(await prepareAvatar(new Uint8Array(MAX_AVATAR_BYTES + 1), 'image/png')).toMatchObject({ ok: false, status: 413 })
    expect(await prepareAvatar(new Uint8Array(80).fill(1), 'image/webp')).toMatchObject({
      ok: false,
      status: 400,
      error: 'The picture is not a readable image/webp image.',
    })
    expect(await prepareAvatar(await testImage('png', 256, 200), 'image/png')).toMatchObject({ ok: false, error: expect.stringContaining('square') })
    expect(await prepareAvatar(await testImage('png', 32), 'image/png')).toMatchObject({ ok: false, error: expect.stringContaining('between 64 and 512') })
    expect(await prepareAvatar(await testImage('png', 1024), 'image/png')).toMatchObject({ ok: false })
  })
})

describe('resolveAvatarStorageDir', () => {
  it('lives in its own namespace under the Drive storage dir', () => {
    expect(resolveAvatarStorageDir({ DRIVE_STORAGE_DIR: '/data/drive' })).toBe('/data/drive/profile')
    expect(resolveAvatarStorageDir({ EE_STATE_DIR: '/var/lib/ee' })).toBe('/var/lib/ee/drive/profile')
  })

  it('fails loud without storage (never a default location)', () => {
    expect(() => resolveAvatarStorageDir({})).toThrow(/Drive storage is not configured/)
  })
})
