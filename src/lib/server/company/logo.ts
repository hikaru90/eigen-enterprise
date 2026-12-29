import type { UponSanitizeAttributeHook, UponSanitizeElementHook } from 'isomorphic-dompurify'
import { join } from 'node:path'
import DOMPurify, { type Config } from 'isomorphic-dompurify'
import sharp from 'sharp'
import { bareLogoType, isLogoType, LOGO_TYPE_LABEL, refuseLogoFile, type LogoType } from '$lib/company/identity'
import { checkLogoCrop, type LogoCrop } from '$lib/company/logo-crop'
import { m } from '$lib/paraglide/messages.js'
import { fixedAreaBlobStore } from '$lib/server/drive-files/live-storage'
import { resolveDriveStorageDir, type BlobStore } from '$lib/server/drive-files/storage'

/**
 * The company logo (Settings → Company): PNG, JPEG, WebP or SVG, at most
 * 1 MB. The server checks what it got — the declared type, the real file
 * header and that sharp can read it as that format — and stores the bytes
 * content-addressed with the Drive's blob helper in their own namespace
 * (<drive dir>/company), like profile pictures (<drive dir>/profile).
 *
 * SVG is markup, so it is never stored as uploaded: a file with scripts or
 * event handlers is refused (say so, instead of quietly breaking it), the
 * rest is sanitized (DOMPurify's SVG profile — editor metadata and links that
 * would run code are dropped) and must still render. The logo route also
 * serves it with a sandboxing CSP, and the app only shows it in <img>.
 */

export const MIN_LOGO_PX = 16
export const MAX_LOGO_PX = 4096

type RasterType = Exclude<LogoType, 'image/svg+xml'>
const SHARP_FORMAT: Record<RasterType, string> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' }

export type LogoCheck =
  | { ok: true; mime: LogoType; bytes: Uint8Array; width: number; height: number }
  | { ok: false; status: 400 | 413 | 415; error: string }

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len))
const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v)

/** The file header says it is this raster type. */
function headerIs(type: RasterType, b: Uint8Array): boolean {
  if (type === 'image/png') return startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (type === 'image/jpeg') return startsWith(b, [0xff, 0xd8, 0xff])
  return b.byteLength >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP'
}

const notA = (type: LogoType): LogoCheck => ({
  ok: false,
  status: 400,
  error: type === 'image/svg+xml' ? m.company_logo_not_svg() : m.company_logo_not_type({ type: LOGO_TYPE_LABEL[type] }),
})

async function readable(bytes: Uint8Array): Promise<{ format?: string; width?: number; height?: number } | null> {
  try {
    return await sharp(Buffer.from(bytes)).metadata()
  } catch {
    return null
  }
}

async function checkRaster(type: RasterType, bytes: Uint8Array): Promise<LogoCheck> {
  if (!headerIs(type, bytes)) return notA(type)
  const meta = await readable(bytes)
  if (!meta || meta.format !== SHARP_FORMAT[type] || !meta.width || !meta.height) return notA(type)
  const { width, height } = meta
  if (Math.min(width, height) < MIN_LOGO_PX) {
    return { ok: false, status: 400, error: m.company_logo_too_small({ width: String(width), height: String(height), min: String(MIN_LOGO_PX) }) }
  }
  if (Math.max(width, height) > MAX_LOGO_PX) {
    return { ok: false, status: 400, error: m.company_logo_too_large_px({ width: String(width), height: String(height), max: String(MAX_LOGO_PX) }) }
  }
  return { ok: true, mime: type, bytes, width, height }
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const SVG_PURIFY: Config = { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['use'] }

async function checkSvg(bytes: Uint8Array): Promise<LogoCheck> {
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return notA('image/svg+xml')
  }
  // Scoped hooks (the repo's DOMPurify pattern): only for this call.
  let scripted = false
  const onElement: UponSanitizeElementHook = (_node, data) => {
    if (data.tagName === 'script') scripted = true
  }
  const onAttribute: UponSanitizeAttributeHook = (_node, data) => {
    if (data.attrName.startsWith('on')) scripted = true
  }
  // A standalone SVG file needs its namespace to render as an image.
  const namespaced = (node: Element) => {
    if (node.nodeName.toLowerCase() === 'svg' && !node.parentElement?.closest('svg') && !node.hasAttribute('xmlns')) {
      node.setAttribute('xmlns', SVG_NS)
    }
  }
  DOMPurify.addHook('uponSanitizeElement', onElement)
  DOMPurify.addHook('uponSanitizeAttribute', onAttribute)
  DOMPurify.addHook('afterSanitizeAttributes', namespaced)
  let clean: string
  try {
    clean = String(DOMPurify.sanitize(source, SVG_PURIFY)).trim()
  } finally {
    DOMPurify.removeHook('uponSanitizeElement', onElement)
    DOMPurify.removeHook('uponSanitizeAttribute', onAttribute)
    DOMPurify.removeHook('afterSanitizeAttributes', namespaced)
  }
  if (scripted) {
    return { ok: false, status: 400, error: m.company_logo_svg_scripts() }
  }
  if (!clean.startsWith('<svg')) return notA('image/svg+xml')
  const out = new TextEncoder().encode(clean)
  const meta = await readable(out)
  if (!meta || meta.format !== 'svg' || !meta.width || !meta.height) return notA('image/svg+xml')
  return { ok: true, mime: 'image/svg+xml', bytes: out, width: meta.width, height: meta.height }
}

/** What Settings → Company accepts as a logo; every refusal says why. */
export async function checkLogo(bytes: Uint8Array, declaredType: string | null): Promise<LogoCheck> {
  const refused = refuseLogoFile(declaredType, bytes.byteLength)
  if (refused) return { ok: false, ...refused }
  const type = bareLogoType(declaredType)
  if (!isLogoType(type)) throw new Error(`refuseLogoFile let through a non-logo type: ${type}`)
  return type === 'image/svg+xml' ? checkSvg(bytes) : checkRaster(type, bytes)
}

/** A cropped logo is at most this many pixels wide (it shows at 48 px at most; this keeps it sharp on any screen). */
export const CROPPED_LOGO_PX = 512

/**
 * Cuts a crop (checkLogoCrop: a square in the image's pixels, which may reach
 * past its edges) out of a raster logo that passed checkLogo, as a PNG at
 * most CROPPED_LOGO_PX wide — PNG so what lies past the image stays
 * transparent. The image is turned upright by its EXIF orientation first,
 * the way the browser showed it while cropping.
 */
export type LogoCut =
  | { ok: true; mime: 'image/png'; bytes: Uint8Array; width: number; height: number; crop: LogoCrop }
  | { ok: false; status: 400; error: string }

export async function cropLogo(original: Uint8Array, rawCrop: unknown): Promise<LogoCut> {
  const { data, info } = await sharp(Buffer.from(original)).rotate().ensureAlpha().png().toBuffer({ resolveWithObject: true })
  const checked = checkLogoCrop(rawCrop, { width: info.width, height: info.height })
  if (!checked.ok) return { ok: false, status: 400, error: checked.error }
  const crop = checked.crop
  const { left, top, size } = crop
  const out = Math.max(MIN_LOGO_PX, Math.min(CROPPED_LOGO_PX, Math.round(size)))
  const scale = out / size
  // The part of the image inside the square, in image pixels, then where it lands in the output.
  const x0 = Math.max(0, Math.floor(left))
  const y0 = Math.max(0, Math.floor(top))
  const x1 = Math.min(info.width, Math.ceil(left + size))
  const y1 = Math.min(info.height, Math.ceil(top + size))
  // Rounding the shown part and its place against the same edges keeps it inside the output.
  const dx0 = Math.max(0, Math.round((x0 - left) * scale))
  const dy0 = Math.max(0, Math.round((y0 - top) * scale))
  const dx1 = Math.min(out, Math.round((x1 - left) * scale))
  const dy1 = Math.min(out, Math.round((y1 - top) * scale))
  const canvas = sharp({ create: { width: out, height: out, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  const layers =
    dx1 > dx0 && dy1 > dy0
      ? [
          {
            input: await sharp(data)
              .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
              .resize(dx1 - dx0, dy1 - dy0, { fit: 'fill' })
              .png()
              .toBuffer(),
            left: dx0,
            top: dy0,
          },
        ]
      : []
  const bytes = new Uint8Array(await canvas.composite(layers).png().toBuffer())
  return { ok: true, mime: 'image/png', bytes, width: out, height: out, crop }
}

/** <drive storage dir>/company — fails loud like the Drive when no storage is configured. */
export function resolveCompanyLogoDir(env: Record<string, string | undefined>): string {
  return join(resolveDriveStorageDir(env), 'company')
}

let live: BlobStore | null = null

export function companyLogoBlobs(env: Record<string, string | undefined> = process.env): BlobStore {
  live ??= fixedAreaBlobStore('company', env)
  return live
}
