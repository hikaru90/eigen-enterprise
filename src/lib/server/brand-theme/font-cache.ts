import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  fontFaceCss,
  fontSlug,
  isFontFile,
  isFontSlug,
  isValidFace,
  localFontUrl,
  parseFontFaceCss,
  type BrandFontFace,
} from '$lib/brand-theme/font-face'

/**
 * The box's own copy of its brand fonts (owner, 2026-12-09: browsers never
 * contact Google Fonts). On first need the server fetches the family's css2
 * stylesheet and its woff2 files once, server-side, and keeps them under
 * `$BRAND_FONT_DIR` (else `$EE_STATE_DIR/brand-fonts`):
 *
 *   <dir>/<slug>/faces.json   the face manifest (weight, style, unicode-range, file)
 *   <dir>/<slug>/<hash>.woff2 the files (content-named), served by /fonts/brand/<slug>/<hash>.woff2
 *
 * A family not downloaded yet (first request, offline box, unknown family)
 * emits no @font-face: the page renders in the stack's generic fallback, the
 * download runs in the background, and its failure is logged, retried later.
 */

const CSS2 = 'https://fonts.googleapis.com/css2'
// A woff2-capable UA: Google serves the format by user agent.
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const WEIGHTS = '400;500;600;700'
const RETRY_AFTER_MS = 10 * 60_000
const MAX_FILE_BYTES = 2 * 1024 * 1024

export type FontFetch = (url: string, init?: RequestInit) => Promise<Response>

export function resolveBrandFontDir(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.BRAND_FONT_DIR?.trim()
  if (explicit) return explicit
  const substrate = env.EE_STATE_DIR?.trim()
  if (substrate) return join(substrate, 'brand-fonts')
  throw new Error(
    'brand font storage is not configured: set BRAND_FONT_DIR to a writable directory, or run under the ee substrate which injects EE_STATE_DIR (fonts then live at $EE_STATE_DIR/brand-fonts).',
  )
}

export type BrandFontCache = {
  /** Faces of a downloaded family; null when not (yet) downloaded. Never fetches. */
  cached(family: string): Promise<BrandFontFace[] | null>
  /** Download the family when missing (deduplicated); resolves to its faces. Throws on failure. */
  ensure(family: string): Promise<BrandFontFace[]>
  /** Bytes of one served file, null when absent or the name is not a font file. */
  file(slug: string, file: string): Promise<Uint8Array | null>
  /** A download of this family failed within the retry window: do not start another yet. */
  recentlyFailed(family: string): boolean
}

export function createBrandFontCache(deps: { dir: () => string; fetch?: FontFetch; now?: () => number }): BrandFontCache {
  const doFetch: FontFetch = deps.fetch ?? ((url, init) => fetch(url, init))
  const now = deps.now ?? Date.now
  const manifests = new Map<string, BrandFontFace[]>()
  const inflight = new Map<string, Promise<BrandFontFace[]>>()
  const failedAt = new Map<string, number>()

  async function readManifest(slug: string): Promise<BrandFontFace[] | null> {
    const hit = manifests.get(slug)
    if (hit) return hit
    try {
      const raw = JSON.parse(await readFile(join(deps.dir(), slug, 'faces.json'), 'utf8')) as BrandFontFace[]
      const faces = Array.isArray(raw) ? raw.filter(isValidFace) : []
      if (faces.length === 0) return null
      manifests.set(slug, faces)
      return faces
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async function stylesheet(family: string): Promise<{ css: string; contentType: string | null }> {
    const name = encodeURIComponent(family).replace(/%20/g, '+')
    // Static families without the full weight range 400 the ranged request: then take the default face.
    for (const q of [`family=${name}:wght@${WEIGHTS}`, `family=${name}`]) {
      const res = await doFetch(`${CSS2}?${q}&display=swap`, { headers: { 'user-agent': UA } })
      if (res.ok) return { css: await res.text(), contentType: res.headers.get('content-type') }
      if (res.status !== 400) throw new Error(`[brand-fonts] ${family}: stylesheet HTTP ${res.status}`)
    }
    throw new Error(`[brand-fonts] ${family}: not a Google Fonts family`)
  }

  async function download(family: string, slug: string): Promise<BrandFontFace[]> {
    const sheet = await stylesheet(family)
    const remote = parseFontFaceCss(sheet.css)
    if (remote.length === 0) {
      // Say what came back (a release gate once got this for two families at once, unexplained).
      const head = sheet.css.slice(0, 160).replace(/\s+/g, ' ')
      throw new Error(
        `[brand-fonts] ${family}: stylesheet lists no woff2 faces (${sheet.contentType ?? 'no content-type'}, ${sheet.css.length} chars: ${JSON.stringify(head)})`,
      )
    }
    const dir = deps.dir()
    const tmp = join(dir, `.${slug}.${process.pid}.${now()}`)
    await mkdir(tmp, { recursive: true })
    try {
      const files = new Map<string, string>()
      const faces: BrandFontFace[] = []
      for (const face of remote) {
        let file = files.get(face.url)
        if (!file) {
          const res = await doFetch(face.url, { headers: { 'user-agent': UA } })
          if (!res.ok) throw new Error(`[brand-fonts] ${family}: font file HTTP ${res.status}`)
          const bytes = new Uint8Array(await res.arrayBuffer())
          if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) throw new Error(`[brand-fonts] ${family}: font file of ${bytes.byteLength} bytes`)
          // Named by content: a URL's bytes never change, so it may cache immutably.
          file = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.woff2`
          await writeFile(join(tmp, file), bytes)
          files.set(face.url, file)
        }
        faces.push({ weight: face.weight, style: face.style, unicodeRange: face.unicodeRange, file })
      }
      await writeFile(join(tmp, 'faces.json'), JSON.stringify(faces))
      await rm(join(dir, slug), { recursive: true, force: true })
      await rename(tmp, join(dir, slug))
      return faces
    } catch (err) {
      await rm(tmp, { recursive: true, force: true })
      throw err
    }
  }

  return {
    async cached(family) {
      const slug = fontSlug(family)
      return slug ? readManifest(slug) : null
    },
    async ensure(family) {
      const slug = fontSlug(family)
      if (!slug) throw new Error(`[brand-fonts] ${JSON.stringify(family)} has no file-safe name`)
      const hit = await readManifest(slug)
      if (hit) return hit
      let job = inflight.get(slug)
      if (!job) {
        job = download(family, slug)
          .then((faces) => {
            manifests.set(slug, faces)
            failedAt.delete(slug)
            return faces
          })
          .catch((err) => {
            failedAt.set(slug, now())
            throw err
          })
          .finally(() => inflight.delete(slug))
        inflight.set(slug, job)
      }
      return job
    },
    async file(slug, file) {
      if (!isFontSlug(slug) || !isFontFile(file)) return null
      try {
        return new Uint8Array(await readFile(join(deps.dir(), slug, file)))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
    },
    recentlyFailed(family) {
      const at = failedAt.get(fontSlug(family) ?? '')
      return at !== undefined && now() - at < RETRY_AFTER_MS
    },
  }
}

/**
 * The @font-face CSS for the families that are downloaded, with box-local URLs.
 * Missing families start their download in the background (not awaited) and
 * are left to the fallback stack for this response.
 */
export async function brandFontFaceCss(cache: BrandFontCache, families: string[]): Promise<string> {
  const out: string[] = []
  for (const family of families) {
    const slug = fontSlug(family)
    if (!slug) continue
    let faces: BrandFontFace[] | null
    try {
      faces = await cache.cached(family)
    } catch (err) {
      console.error('[brand-fonts] cache unreadable; the fallback stack stays', err)
      continue
    }
    if (faces) {
      out.push(fontFaceCss(family, faces, (f) => localFontUrl(slug, f)))
      continue
    }
    if (cache.recentlyFailed(family)) continue
    cache.ensure(family).catch((err) => console.error('[brand-fonts] download failed; the fallback stack stays', err))
  }
  return out.join('\n')
}

/**
 * The @font-face CSS with the files inlined as data: URLs, for headless renders
 * (brand material) that load nothing from the network. Awaits the download;
 * a family that cannot be had is left out (the renderer's font check fails loud).
 */
export async function inlineBrandFontFaceCss(cache: BrandFontCache, families: string[]): Promise<string> {
  const out: string[] = []
  for (const family of families) {
    const slug = fontSlug(family)
    if (!slug) continue
    let faces: BrandFontFace[]
    try {
      faces = await cache.ensure(family)
    } catch (err) {
      console.error(`[brand-fonts] ${family} unavailable for the render`, err)
      continue
    }
    const data = new Map<string, string>()
    for (const face of faces) {
      if (data.has(face.file)) continue
      const bytes = await cache.file(slug, face.file)
      if (bytes) data.set(face.file, `data:font/woff2;base64,${Buffer.from(bytes).toString('base64')}`)
    }
    out.push(fontFaceCss(family, faces.filter((f) => data.has(f.file)), (f) => data.get(f.file)!))
  }
  return out.join('\n')
}

let live: BrandFontCache | null = null
/** The process-wide cache over the box's state dir. */
export function brandFontCache(): BrandFontCache {
  live ??= createBrandFontCache({ dir: () => resolveBrandFontDir() })
  return live
}
