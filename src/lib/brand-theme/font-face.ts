/**
 * Self-hosted brand fonts (owner, 2026-12-09: a visitor's browser never contacts
 * Google Fonts). The box downloads a family's woff2 files once (server-side,
 * src/lib/server/brand-theme/font-cache.ts), keeps them in its own state dir and
 * serves them from its own origin under /fonts/brand/<slug>/<file>. This module
 * is the pure part: the slug, the face manifest, parsing the upstream stylesheet
 * and emitting the @font-face rules the layout inlines.
 */

/** One downloaded face: what the @font-face rule declares plus its local file name. */
export type BrandFontFace = {
  weight: string
  style: 'normal' | 'italic'
  unicodeRange: string | null
  file: string
}

/** A face as the upstream stylesheet declares it (remote url, before download). */
export type RemoteFontFace = Omit<BrandFontFace, 'file'> & { url: string }

export const BRAND_FONT_ROUTE = '/fonts/brand'

const FILE_RE = /^[0-9a-f]{16}\.woff2$/
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const WEIGHT_RE = /^[0-9]{1,3}(?: [0-9]{1,3})?$/
const RANGE_RE = /^[Uu]\+[0-9A-Fa-f?]+(?:-[0-9A-Fa-f]+)?(?:,\s*[Uu]\+[0-9A-Fa-f?]+(?:-[0-9A-Fa-f]+)?)*$/

/** The family's URL/dir name: lowercase ASCII words joined by dashes ("IBM Plex Mono" → "ibm-plex-mono"). */
export function fontSlug(family: string): string | null {
  const slug = family
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return SLUG_RE.test(slug) && slug.length <= 64 ? slug : null
}

export const isFontSlug = (s: string) => SLUG_RE.test(s) && s.length <= 64
export const isFontFile = (s: string) => FILE_RE.test(s)

/** Only the shapes the CSS emitter may write — a manifest entry outside them is dropped. */
export function isValidFace(face: BrandFontFace): boolean {
  return (
    WEIGHT_RE.test(face.weight) &&
    (face.style === 'normal' || face.style === 'italic') &&
    (face.unicodeRange === null || RANGE_RE.test(face.unicodeRange)) &&
    FILE_RE.test(face.file)
  )
}

/**
 * The @font-face blocks of a Google Fonts css2 stylesheet (fetched server-side
 * with a woff2-capable user agent). Parses the CSS syntax only; a block without
 * a woff2 url or with an unexpected value is skipped.
 */
export function parseFontFaceCss(css: string): RemoteFontFace[] {
  const faces: RemoteFontFace[] = []
  for (const [, body] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const prop = (name: string) => new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body)?.[1].trim() ?? null
    // A woff2 face: its URL ends in .woff2, or Google serves it as /l/font?kit=… declared format('woff2')
    // (it does so intermittently; every face of a family then came back without the suffix).
    const url =
      /url\(\s*['"]?(https:\/\/[^'")\s]+\.woff2)['"]?\s*\)/.exec(body)?.[1] ??
      /url\(\s*['"]?(https:\/\/[^'")\s]+)['"]?\s*\)\s*format\(\s*['"]woff2['"]\s*\)/.exec(body)?.[1]
    const weight = prop('font-weight') ?? '400'
    const style = prop('font-style') ?? 'normal'
    const unicodeRange = prop('unicode-range')
    if (!url || !WEIGHT_RE.test(weight) || (style !== 'normal' && style !== 'italic')) continue
    if (unicodeRange !== null && !RANGE_RE.test(unicodeRange)) continue
    faces.push({ url, weight, style, unicodeRange })
  }
  return faces
}

/** A family name safe inside a quoted CSS string. */
const cssFamily = (family: string) => family.replace(/["'\\;{}<>]/g, '')

/**
 * The @font-face rules of a family. `src(face)` is where its bytes come from:
 * the box's own URL for the app, a data: URL for headless renders.
 */
export function fontFaceCss(
  family: string,
  faces: BrandFontFace[],
  src: (face: BrandFontFace) => string,
): string {
  return faces
    .filter(isValidFace)
    .map((face) =>
      [
        '@font-face{',
        `font-family:"${cssFamily(family)}";`,
        `font-style:${face.style};`,
        `font-weight:${face.weight};`,
        'font-display:swap;',
        `src:url("${src(face).replace(/["\\<>]/g, '')}") format("woff2");`,
        face.unicodeRange ? `unicode-range:${face.unicodeRange};` : '',
        '}',
      ].join(''),
    )
    .join('\n')
}

/** The box-local URL of one face. */
export function localFontUrl(slug: string, face: BrandFontFace): string {
  return `${BRAND_FONT_ROUTE}/${slug}/${face.file}`
}
