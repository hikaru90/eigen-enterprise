/**
 * Font stacks of a brand's token set (phase brand-picker, B4 §3.4): the font roles, their generic
 * fallbacks and the brand families the box self-hosts. Core-owned: the root layout applies the active visual set
 * to the whole app with them, and the brand module's design-system view and materials use the same.
 */
import { FONT_CLASS_TABLE, type FontClass } from './fonts'

export const FONT_ROLES = ['--font-display', '--font-sans', '--font-mono'] as const
type FontRole = (typeof FONT_ROLES)[number]

/** CSS generic family keywords (exact list) — never fetched as web fonts. */
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
])

const FALLBACK_BY_CLASS: Record<FontClass, string> = {
  sans: 'ui-sans-serif, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, serif',
  display: 'ui-serif, Georgia, serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
}

const FALLBACK_BY_ROLE: Record<FontRole, FontClass> = {
  '--font-display': 'serif',
  '--font-sans': 'sans',
  '--font-mono': 'mono',
}

/** Split a font-family value into its families (quotes stripped). */
export function fontFamilies(value: string): string[] {
  return value
    .split(',')
    .map((part) =>
      part
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim(),
    )
    .filter((part) => part.length > 0)
}

/** The leading (brand) family of a font-family value, or null when it is only generics. */
export function primaryFamily(value: string): string | null {
  const [first] = fontFamilies(value)
  return first && !GENERIC_FAMILIES.has(first) ? first : null
}

/**
 * A font stack that always ends in generic fallbacks: the brand family first,
 * then the fallback for its class (exact FONT_CLASS_TABLE lookup; an unknown
 * family takes its role's class). Values that already end in a generic stay.
 */
export function withFontFallback(role: FontRole, value: string): string {
  const families = fontFamilies(value)
  if (families.length > 0 && GENERIC_FAMILIES.has(families[families.length - 1])) return value
  const lead = primaryFamily(value)
  const cls = (lead ? FONT_CLASS_TABLE[lead] : undefined) ?? FALLBACK_BY_ROLE[role]
  return `${value.trim()}, ${FALLBACK_BY_CLASS[cls]}`
}

/**
 * The distinct brand families of a token record's font roles (display, sans,
 * mono), in role order. Their files are self-hosted by the box (font-face.ts);
 * generic keywords are never fetched.
 */
export function brandFontFamilies(...records: (Record<string, string> | null | undefined)[]): string[] {
  const seen = new Set<string>()
  for (const cssVars of records) {
    if (!cssVars) continue
    for (const role of FONT_ROLES) {
      const value = cssVars[role]
      const family = value ? primaryFamily(value) : null
      if (family) seen.add(family)
    }
  }
  return [...seen]
}

/** Every font role of a token record with its generic fallback stack appended. */
export function withFontFallbacks(vars: Record<string, string>): Record<string, string> {
  const out = { ...vars }
  for (const role of FONT_ROLES) {
    if (out[role]) out[role] = withFontFallback(role, out[role])
  }
  return out
}
