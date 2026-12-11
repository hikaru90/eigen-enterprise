import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { CHAT_IMAGE_MAX_EDGE, compressChatImage } from './chat-image'

const noisy = async (w: number, h: number, channels: 3 | 4, format: 'jpeg' | 'png') => {
  const raw = Buffer.alloc(w * h * channels)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24
  if (channels === 4) for (let i = 3; i < raw.length; i += 4) raw[i] = i % 8 === 3 ? 0 : 255
  const img = sharp(raw, { raw: { width: w, height: h, channels } })
  return new Uint8Array(await (format === 'jpeg' ? img.jpeg({ quality: 100 }) : img.png()).toBuffer())
}

describe('compressChatImage', () => {
  it('shrinks a large photo to a 2560 px long edge as WebP', async () => {
    const bytes = await noisy(4000, 1000, 3, 'jpeg')
    const out = await compressChatImage({ name: 'photo.JPG', mime: 'image/jpeg', bytes })
    expect(out.mime).toBe('image/webp')
    expect(out.name).toBe('photo.webp')
    expect(out.bytes.byteLength).toBeLessThan(bytes.byteLength)
    const meta = await sharp(out.bytes).metadata()
    expect([meta.width, meta.height]).toEqual([CHAT_IMAGE_MAX_EDGE, 640])
    expect(meta.exif).toBeUndefined()
  })

  it('applies EXIF rotation before resizing', async () => {
    const bytes = new Uint8Array(
      await sharp(await noisy(3000, 1000, 3, 'jpeg')).withMetadata({ orientation: 6 }).jpeg({ quality: 100 }).toBuffer(),
    )
    const out = await compressChatImage({ name: 'p.jpg', mime: 'image/jpeg', bytes })
    const meta = await sharp(out.bytes).metadata()
    expect([meta.width, meta.height]).toEqual([Math.round(CHAT_IMAGE_MAX_EDGE / 3), CHAT_IMAGE_MAX_EDGE])
  })

  it('keeps transparency (lossless WebP)', async () => {
    const bytes = await noisy(3000, 300, 4, 'png')
    const out = await compressChatImage({ name: 'a.png', mime: 'image/png', bytes })
    expect(out.mime).toBe('image/webp')
    expect((await sharp(out.bytes).metadata()).hasAlpha).toBe(true)
  })

  it('leaves GIF, SVG and non-images untouched', async () => {
    for (const mime of ['image/gif', 'image/svg+xml', 'application/pdf', null]) {
      const f = { name: 'x', mime, bytes: new Uint8Array([1, 2, 3]) }
      expect(await compressChatImage(f)).toBe(f)
    }
  })

  it('fails loud on bytes that are not the image they claim', async () => {
    await expect(compressChatImage({ name: 'b.png', mime: 'image/png', bytes: new Uint8Array(10) })).rejects.toThrow()
  })
})
