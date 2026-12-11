import sharp from 'sharp'

/**
 * Chat images (Messages attachments, call chat pastes) are normalised on upload, server-side,
 * so the UI, the `ee` CLI and the agent all get the same file (wish bda5c6b4):
 * EXIF rotation applied, long edge at most CHAT_IMAGE_MAX_EDGE, metadata stripped,
 * re-encoded as WebP — quality 90 for photos, lossless when the image has transparency.
 * The original bytes stay when the result is not smaller. GIF (may be animated), SVG
 * and anything that is not a still raster image pass through untouched.
 */
export const CHAT_IMAGE_MAX_EDGE = 2560
export const CHAT_IMAGE_QUALITY = 90
/** The largest image accepted in a chat, before compression. */
export const MAX_CHAT_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024

const COMPRESSIBLE = /^image\/(png|jpe?g|webp|avif)$/i

export type ChatImageFile = { name: string; mime: string | null; bytes: Uint8Array }

export function isCompressibleChatImage(mime: string | null): boolean {
  return mime !== null && COMPRESSIBLE.test(mime)
}

export function chatImageTooLargeMessage(name: string, size: number): string {
  const mb = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`
  return `“${name}” is ${mb(size)}; an image in a chat can be at most ${mb(MAX_CHAT_IMAGE_UPLOAD_BYTES)}.`
}

function webpName(name: string): string {
  const dot = name.lastIndexOf('.')
  return `${dot > 0 ? name.slice(0, dot) : name}.webp`
}

/**
 * The normalised image, or the input itself when it is not compressible, or when it already fits
 * the edge limit and re-encoding would not shrink it. An image over the edge limit is always the
 * resized one (the limit holds even when the smaller picture is not a smaller file).
 */
export async function compressChatImage(file: ChatImageFile): Promise<ChatImageFile> {
  if (!isCompressibleChatImage(file.mime)) return file
  const input = sharp(file.bytes, { failOn: 'error' })
  const meta = await input.metadata()
  if ((meta.pages ?? 1) > 1) return file // animated WebP/AVIF: leave the frames alone
  const out = await input
    .rotate() // apply EXIF orientation; the output carries no metadata
    .resize({ width: CHAT_IMAGE_MAX_EDGE, height: CHAT_IMAGE_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp(meta.hasAlpha ? { lossless: true, effort: 4 } : { quality: CHAT_IMAGE_QUALITY, effort: 4 })
    .toBuffer()
  // Orientations 5–8 swap width and height; either way the long edge decides.
  const resized = Math.max(meta.width ?? 0, meta.height ?? 0) > CHAT_IMAGE_MAX_EDGE
  if (!resized && out.byteLength >= file.bytes.byteLength) return file
  return { name: webpName(file.name), mime: 'image/webp', bytes: new Uint8Array(out) }
}
