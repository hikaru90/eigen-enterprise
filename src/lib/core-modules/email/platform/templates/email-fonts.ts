import { BRAND_FONT_ROUTE, type BrandFontFace } from '$lib/brand-theme/font-face'
import { fontFamilies, primaryFamily, withFontFallback } from '$lib/brand-theme/font-stack'

/**
 * The brand's typeface in a mail: which files a mail names in its @font-face rules, and the stack a mail app
 * without web fonts (Gmail, Outlook on Windows) falls back to. The files are the box's own copies under
 * /fonts/brand, or a font of the email asset library; a render for a mail client makes the addresses absolute.
 * Pure; the live loading is `loadEmailFonts` with the box's font cache.
 */

export type EmailFontFace = { weight: string; style: 'normal' | 'italic'; unicodeRange: string | null; url: string; format: string }
export type EmailFontFamily = { family: string; faces: EmailFontFace[] }

const EMAIL_STACK = {
  serif: "Georgia, 'Times New Roman', serif",
  'sans-serif': "'Helvetica Neue', Arial, sans-serif",
  monospace: 'Menlo, Consolas, monospace',
} as const

/** The font stack of a role for a mail: the brand's family, then installed fonts of the same kind. */
export function emailFontStack(role: '--font-sans' | '--font-display', value: string | undefined): string | null {
  if (!value?.trim()) return null
  const own = value.split(',').map((f) => f.trim()).filter((f) => f && primaryFamily(f))
  const generic = fontFamilies(withFontFallback(role, value)).at(-1)!
  const rest = EMAIL_STACK[generic as keyof typeof EMAIL_STACK] ?? EMAIL_STACK['sans-serif']
  const named = own.filter((f) => !rest.split(',').some((r) => primaryFamily(r) === primaryFamily(f)))
  return named.length > 0 ? `${named.join(', ')}, ${rest}` : rest
}

/** The weights the studio's sections use: text, half-bold, bold. */
const WEIGHTS = new Set(['400', '600', '700'])

/** The faces a mail may need, one per file: a variable font is one file for every weight. */
export function facesForEmail(faces: EmailFontFace[]): EmailFontFace[] {
  const upright = faces.filter((f) => f.style === 'normal')
  const used = upright.filter((f) => WEIGHTS.has(f.weight))
  const byFile = new Map<string, EmailFontFace[]>()
  for (const f of used.length > 0 ? used : upright) byFile.set(`${f.url} ${f.unicodeRange ?? ''}`, [...(byFile.get(`${f.url} ${f.unicodeRange ?? ''}`) ?? []), f])
  return [...byFile.values()].map((same) => {
    const weights = same.flatMap((f) => f.weight.split(' ').map(Number))
    const [min, max] = [Math.min(...weights), Math.max(...weights)]
    return { ...same[0]!, weight: min === max ? String(min) : `${min} ${max}` }
  })
}

/** Whether a CSS unicode-range covers one of the characters. */
function covers(range: string | null, codes: ReadonlySet<number>): boolean {
  if (range === null) return true
  return range.split(',').some((part) => {
    const [from, to] = part.trim().replace(/^u\+/i, '').split('-')
    const low = parseInt(from!.replace(/\?/g, '0'), 16)
    const high = parseInt((to ?? from!).replace(/\?/g, 'f'), 16)
    for (const c of codes) if (c >= low && c <= high) return true
    return false
  })
}

/** The @font-face rules for the characters a mail uses. Inside @media so Outlook on Windows, which cannot read them, skips them. */
export function emailFontCss(fonts: EmailFontFamily[], text: string): string {
  const codes = new Set([...text].map((c) => c.codePointAt(0)!))
  const rules = fonts.flatMap(({ family, faces }) =>
    faces
      .filter((f) => covers(f.unicodeRange, codes))
      .map(
        (f) =>
          `@font-face{font-family:'${family.replace(/["'\\;{}<>]/g, '')}';font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url('${f.url.replace(/["'\\<>()\s]/g, '')}') format('${f.format}');${f.unicodeRange ? `unicode-range:${f.unicodeRange};` : ''}}`,
      ),
  )
  return rules.length > 0 ? `@media screen{${rules.join('')}}` : ''
}

/** A rendered mail with its brand fonts named in the head. Outlook on Windows gets a plain installed font, or it would show Times. */
export function withEmailFonts(html: string, fonts: EmailFontFamily[] | undefined): string {
  if (!fonts || fonts.length === 0) return html
  const css = emailFontCss(fonts, html)
  if (!css) return html
  const head = `<style data-owl-fonts>${css}</style><!--[if mso]><style>table,td,p,a,span,h1,h2,h3{font-family:Arial,sans-serif !important;}</style><![endif]-->`
  if (!html.includes('</head>')) throw new Error('The rendered mail has no head to name its fonts in')
  return html.replace('</head>', () => `${head}</head>`)
}

/** What is asked of the box's font cache (server/brand-theme/font-cache.ts). */
export type EmailFontSource = { ensure(family: string): Promise<BrandFontFace[]>; recentlyFailed(family: string): boolean; slug(family: string): string | null }
/** A font file the company put into the email asset library: its name is the family. */
export type EmailFontAsset = { name: string; path: string; mime: string }

const FORMATS: Record<string, string> = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'truetype', 'font/otf': 'opentype' }

/**
 * The files of the fonts these email values name: uploaded for email, else the design system's own, else the box's copies. A family whose files cannot be had is logged and left to its
 * stack's installed fonts, as on the company's website: a mail never waits for a font.
 */
export async function loadEmailFonts(tokens: Record<string, string>, source: EmailFontSource, assets: EmailFontAsset[], brand: (families: string[]) => Promise<EmailFontFamily[]> = async () => []): Promise<EmailFontFamily[]> {
  const families = [...new Set([tokens.font, tokens.headingFont].map((v) => (v ? primaryFamily(v) : null)).filter((f): f is string => f !== null))]
  const out: EmailFontFamily[] = []
  const uploaded = (family: string) => assets.some((a) => a.name.trim().toLowerCase() === family.toLowerCase() && FORMATS[a.mime])
  const open = families.filter((f) => !uploaded(f))
  let ofBrand: EmailFontFamily[] = []
  try {
    if (open.length > 0) ofBrand = await brand(open)
  } catch (err) {
    console.error(`[email] the brand's own files of ${open.join(', ')} cannot be read; the fonts are looked for elsewhere`, err)
  }
  for (const family of families) {
    const fromBrand = ofBrand.find((f) => f.family === family)
    if (fromBrand) {
      out.push(fromBrand)
      continue
    }
    const own = assets.find((a) => a.name.trim().toLowerCase() === family.toLowerCase() && FORMATS[a.mime])
    if (own) {
      out.push({ family, faces: [{ weight: '100 900', style: 'normal', unicodeRange: null, url: own.path, format: FORMATS[own.mime]! }] })
      continue
    }
    const slug = source.slug(family)
    if (!slug || source.recentlyFailed(family)) continue
    try {
      const faces = await source.ensure(family)
      out.push({ family, faces: facesForEmail(faces.map((f) => ({ weight: f.weight, style: f.style, unicodeRange: f.unicodeRange, url: `${BRAND_FONT_ROUTE}/${slug}/${f.file}`, format: 'woff2' }))) })
    } catch (err) {
      console.error(`[email] the font ${family} cannot be named in mails; its fallback stack stays`, err)
    }
  }
  return out
}
