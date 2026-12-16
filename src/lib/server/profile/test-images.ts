import sharp from 'sharp'

/** Real encoded pictures for the avatar specs (prepareAvatar decodes what it gets). */
export async function testImage(format: 'png' | 'jpeg' | 'webp', width = 256, height = width): Promise<Uint8Array> {
  const img = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 60 } } })
  const out = format === 'png' ? img.png() : format === 'jpeg' ? img.jpeg() : img.webp()
  return new Uint8Array(await out.toBuffer())
}
