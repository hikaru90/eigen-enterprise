import { formatHex, parse } from 'culori'

/**
 * What a website's markup and stylesheets say about its design (Owlery's design-asset-fetch
 * service, ported): the stylesheet and font-face URLs, the logo the markup declares, and — new
 * in eigenEnterprise — the colours, font families and corner radii the CSS uses, with where it
 * uses them. Structure only: this reads declarations and counts them; which colour is the
 * brand's primary is decided by the decision model (design/infer.ts), never guessed here.
 * Fetching is the caller's (fetchPublicUrl: public addresses only, checked at connect time).
 */

export const MAX_STYLESHEETS = 8
export const MAX_FONT_FACES = 12
/** At most this many colours / fonts / radii are offered to the decision model. */
export const MAX_COLOR_FACTS = 14
export const MAX_FONT_FACTS = 8
export const MAX_RADIUS_FACTS = 6

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const m = tag.match(re)
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null
}

function resolveAgainst(href: string, base: URL): URL | null {
  try {
    const url = new URL(href, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function findLinkTags(html: string, relNeedles: string[]): string[] {
  const tags: string[] = []
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (getAttr(m[0], 'rel') ?? '').toLowerCase().split(/\s+/)
    if (relNeedles.some((n) => rel.includes(n))) tags.push(m[0])
  }
  return tags
}

/**
 * The logo the page declares, by markup: apple-touch-icon, then the largest declared icon, then
 * og:image, then the first image inside <header>.
 */
export function extractLogoUrl(html: string, baseUrl: URL): string | null {
  for (const tag of findLinkTags(html, ['apple-touch-icon'])) {
    const href = getAttr(tag, 'href')
    const resolved = href ? resolveAgainst(href, baseUrl) : null
    if (resolved) return resolved.toString()
  }
  const icons = findLinkTags(html, ['icon'])
    .map((tag) => ({ href: getAttr(tag, 'href'), size: Number((getAttr(tag, 'sizes') ?? '').match(/(\d+)/)?.[1] ?? 0) }))
    .filter((x): x is { href: string; size: number } => Boolean(x.href))
    .sort((a, b) => b.size - a.size)
  for (const item of icons) {
    const resolved = resolveAgainst(item.href, baseUrl)
    if (resolved) return resolved.toString()
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    if ((getAttr(m[0], 'property') ?? '').toLowerCase() !== 'og:image') continue
    const content = getAttr(m[0], 'content')
    const resolved = content ? resolveAgainst(content, baseUrl) : null
    if (resolved) return resolved.toString()
  }
  const header = html.match(/<header\b[^>]*>([\s\S]*?)<\/header>/i)
  const img = header?.[1]?.match(/<img\b[^>]*>/i)
  const src = img ? getAttr(img[0], 'src') : null
  const resolved = src ? resolveAgainst(src, baseUrl) : null
  return resolved ? resolved.toString() : null
}

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'use.typekit.net', 'fonts.bunny.net']

/** The page's stylesheet URLs (font services first), at most MAX_STYLESHEETS. */
export function extractStylesheetUrls(html: string, baseUrl: URL): string[] {
  const first: string[] = []
  const rest: string[] = []
  for (const tag of findLinkTags(html, ['stylesheet', 'preload'])) {
    const rel = (getAttr(tag, 'rel') ?? '').toLowerCase()
    const as = (getAttr(tag, 'as') ?? '').toLowerCase()
    const href = getAttr(tag, 'href')
    if (!href) continue
    if (rel.includes('preload') && as !== 'style') continue
    const url = resolveAgainst(href, baseUrl)
    if (!url) continue
    ;(FONT_HOSTS.some((h) => url.hostname.toLowerCase().endsWith(h)) ? first : rest).push(url.toString())
  }
  return [...new Set([...first, ...rest])].slice(0, MAX_STYLESHEETS)
}

/** The page's own <style> blocks and style="" attributes, as CSS text. */
export function inlineCss(html: string): string {
  const blocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]!)
  const attrs = [...html.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)].map((m) => `[inline]{${m[1]}}`)
  return [...blocks, ...attrs].join('\n')
}

export type ParsedFontFace = { family: string; url: string; format: string }

function pickBestSrc(srcValue: string, cssBaseUrl: URL): { url: string; format: string } | null {
  const candidates: Array<{ url: string; format: string; rank: number }> = []
  for (const part of srcValue.split(/,(?![^(]*\))/)) {
    const urlMatch = part.match(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/i)
    if (!urlMatch) continue
    const rawUrl = urlMatch[1]!
    if (rawUrl.startsWith('data:')) continue
    const formatMatch = part.match(/format\(\s*['"]?([^'")\s]+)['"]?\s*\)/i)
    const ext = rawUrl.split('?')[0]!.split('.').pop()?.toLowerCase() ?? ''
    const format = (formatMatch?.[1] ?? ext).toLowerCase()
    let rank: number
    if (format.includes('woff2') || ext === 'woff2') rank = 3
    else if (format.includes('woff') || ext === 'woff') rank = 2
    else if (format.includes('truetype') || format.includes('ttf') || ext === 'ttf') rank = 1
    else if (format.includes('opentype') || format.includes('otf') || ext === 'otf') rank = 1
    else continue
    const resolved = resolveAgainst(rawUrl, cssBaseUrl)
    if (!resolved) continue
    candidates.push({ url: resolved.toString(), format, rank })
  }
  candidates.sort((a, b) => b.rank - a.rank)
  const best = candidates[0]
  return best ? { url: best.url, format: best.format } : null
}

/** Every @font-face of a stylesheet with its best downloadable source (woff2 > woff > ttf/otf). */
export function parseFontFaces(css: string, cssBaseUrl: URL | string): ParsedFontFace[] {
  const base = typeof cssBaseUrl === 'string' ? new URL(cssBaseUrl) : cssBaseUrl
  const faces: ParsedFontFace[] = []
  const seen = new Set<string>()
  for (const m of css.matchAll(/@font-face\s*\{([^}]+)\}/gi)) {
    const body = m[1]!
    const familyMatch = body.match(/font-family\s*:\s*['"]?([^'";}]+)['"]?/i)
    const srcMatch = body.match(/src\s*:\s*([^;]+)/i)
    if (!familyMatch || !srcMatch) continue
    const family = familyMatch[1]!.trim().replace(/^['"]|['"]$/g, '')
    if (!family) continue
    const best = pickBestSrc(srcMatch[1]!, base)
    if (!best) continue
    const key = `${family.toLowerCase()}|${best.url}`
    if (seen.has(key)) continue
    seen.add(key)
    faces.push({ family, url: best.url, format: best.format })
    if (faces.length >= MAX_FONT_FACES) break
  }
  return faces
}

/** First face per family (usually the regular weight). */
export function uniqueFontsByFamily(faces: ParsedFontFace[]): ParsedFontFace[] {
  const seen = new Set<string>()
  return faces.filter((f) => {
    const key = f.family.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ─── what the CSS uses ──────────────────────────────────────────────────────

/** One colour the CSS uses: how often, as which properties, on which selectors, under which custom-property names. */
export type ColorFact = { hex: string; count: number; properties: string[]; selectors: string[]; variables: string[] }
export type FontFact = { family: string; count: number; selectors: string[]; hasFontFace: boolean }
export type RadiusFact = { value: string; count: number; selectors: string[] }

export type SiteFacts = {
  colors: ColorFact[]
  fonts: FontFact[]
  radii: RadiusFact[]
}

const COLOR_PROPS = new Set(['color', 'background', 'background-color', 'border-color', 'border', 'border-top', 'border-bottom', 'outline-color', 'fill', 'stroke', 'text-decoration-color'])
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'inherit', 'initial', 'unset', '-apple-system', 'blinkmacsystemfont'])

/** CSS rules as (selector, declarations), media queries flattened, comments removed. */
export function cssRules(css: string): Array<{ selector: string; decls: Array<[string, string]> }> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Array<{ selector: string; decls: Array<[string, string]> }> = []
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1]!.trim().replace(/\s+/g, ' ')
    if (!selector || selector.startsWith('@font-face')) continue
    const decls: Array<[string, string]> = []
    for (const d of m[2]!.split(';')) {
      const i = d.indexOf(':')
      if (i <= 0) continue
      decls.push([d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/i, '').trim()])
    }
    if (decls.length > 0) out.push({ selector: selector.slice(0, 80), decls })
  }
  return out
}

/** Every colour literal in a CSS value, as hex (opaque colours only). */
function colorsIn(value: string): string[] {
  const out: string[] = []
  for (const m of value.matchAll(/#[0-9a-f]{3,8}\b|(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\([^)]*\)/gi)) {
    const c = parse(m[0])
    if (!c || (c.alpha !== undefined && c.alpha < 0.95)) continue
    const hex = formatHex(c)
    if (hex) out.push(hex)
  }
  return out
}

function firstFamily(value: string): string | null {
  for (const raw of value.split(',')) {
    const name = raw.trim().replace(/^['"]|['"]$/g, '').trim()
    if (!name || name.startsWith('var(')) continue
    if (GENERIC_FAMILIES.has(name.toLowerCase())) return null
    return name
  }
  return null
}

const push = (list: string[], v: string, max = 4) => {
  if (!list.includes(v) && list.length < max) list.push(v)
}

/** Counts the colours, font families and radii the CSS uses (most used first). */
export function siteFacts(css: string, fontFaces: ParsedFontFace[]): SiteFacts {
  const colors = new Map<string, ColorFact>()
  const fonts = new Map<string, FontFact>()
  const radii = new Map<string, RadiusFact>()
  const faceFamilies = new Set(fontFaces.map((f) => f.family.toLowerCase()))
  for (const rule of cssRules(css)) {
    for (const [prop, value] of rule.decls) {
      if (prop.startsWith('--')) {
        for (const hex of colorsIn(value)) {
          const f = colors.get(hex) ?? { hex, count: 0, properties: [], selectors: [], variables: [] }
          f.count += 1
          push(f.variables, prop, 6)
          colors.set(hex, f)
        }
        continue
      }
      if (COLOR_PROPS.has(prop)) {
        for (const hex of colorsIn(value)) {
          const f = colors.get(hex) ?? { hex, count: 0, properties: [], selectors: [], variables: [] }
          f.count += 1
          push(f.properties, prop)
          push(f.selectors, rule.selector)
          colors.set(hex, f)
        }
      } else if (prop === 'font-family' || prop === 'font') {
        // The `font` shorthand ends with the family list, after the size (and line height).
        const family = firstFamily(prop === 'font' ? (value.split(/\d+(?:\.\d+)?(?:px|rem|em|pt|%)(?:\/\S+)?\s+/).pop() ?? '') : value)
        if (!family) continue
        const key = family.toLowerCase()
        const f = fonts.get(key) ?? { family, count: 0, selectors: [], hasFontFace: faceFamilies.has(key) }
        f.count += 1
        push(f.selectors, rule.selector)
        fonts.set(key, f)
      } else if (prop === 'border-radius') {
        const v = value.split(/\s+/)[0]!
        if (!/^\d+(?:\.\d+)?(?:px|rem)$/.test(v)) continue
        const px = v.endsWith('rem') ? `${Math.round(parseFloat(v) * 16)}px` : `${Math.round(parseFloat(v))}px`
        const f = radii.get(px) ?? { value: px, count: 0, selectors: [] }
        f.count += 1
        push(f.selectors, rule.selector)
        radii.set(px, f)
      }
    }
  }
  const byCount = <T extends { count: number }>(m: Map<string, T>, max: number) => [...m.values()].sort((a, b) => b.count - a.count).slice(0, max)
  return { colors: byCount(colors, MAX_COLOR_FACTS), fonts: byCount(fonts, MAX_FONT_FACTS), radii: byCount(radii, MAX_RADIUS_FACTS) }
}

/** The page's visible text (scripts, styles and markup removed), for the notes writer. */
export function visibleText(html: string, max = 6000): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}
