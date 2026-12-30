import { formatHex, parse } from 'culori'
import { contrastRatio, parseColor } from '$lib/brand-theme/contrast'
import { emailFontStack, type EmailFontFamily } from './email-fonts'

/**
 * The Brand inside email (plan/phase-polish-1.md P-6: layouts use ee's Brand
 * instead of Owlery's design systems). Email clients understand neither CSS
 * variables nor oklch, so the active visual set's tokens are resolved to hex
 * colours and plain font stacks, available as `{{ brand.* }}` in layouts and
 * templates. With no active set the app's own style applies — the same rule
 * as the rest of the app (an active set is the only way to restyle).
 */

export type EmailBrand = {
  /** Where the tokens came from (shown on the Layouts page). */
  source: 'visual_set' | 'app_default'
  /** Null until the company is named; then {{ brand.companyName }} counts as a missing variable. */
  companyName: string | null
  tokens: Record<string, string>
  /**
   * The tokens Marketing mail › Design sets on top of the Brand for email (withEmailDesign);
   * absent or empty when every token follows the Brand.
   */
  emailDesign?: string[]
  /** The brand's font files at public addresses, for the mail's @font-face rules (email-fonts.ts). */
  fonts?: EmailFontFamily[]
}

/** The email design tokens, in the order the design page lists them. */
export const EMAIL_TOKEN_NAMES = [
  'primary',
  'primaryForeground',
  'accent',
  'accentForeground',
  'background',
  'surface',
  'foreground',
  'muted',
  'mutedForeground',
  'border',
  'font',
  'headingFont',
  'radius',
] as const
export type EmailTokenName = (typeof EMAIL_TOKEN_NAMES)[number]

export const EMAIL_COLOR_TOKENS: readonly EmailTokenName[] = ['primary', 'primaryForeground', 'accent', 'accentForeground', 'background', 'surface', 'foreground', 'muted', 'mutedForeground', 'border']
export const EMAIL_FONT_TOKENS: readonly EmailTokenName[] = ['font', 'headingFont']

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const RADIUS = /^\d{1,2}px$/
/** A font stack: family names, quotes, commas, spaces, hyphens — nothing that could leave a CSS value. */
const FONT_STACK = /^[\p{L}\p{N} ,'_-]{1,200}$/u

/** Why `value` is not a valid email value for `token`; null when it is. Structure only. */
export function emailTokenProblem(token: string, value: string): string | null {
  if (!(EMAIL_TOKEN_NAMES as readonly string[]).includes(token)) return `“${token}” is not an email design token (${EMAIL_TOKEN_NAMES.join(', ')}).`
  const v = value.trim()
  if ((EMAIL_COLOR_TOKENS as readonly string[]).includes(token)) return HEX.test(v) ? null : `${token} is a hex colour like #1a2b3c (got “${value}”).`
  if ((EMAIL_FONT_TOKENS as readonly string[]).includes(token)) return FONT_STACK.test(v) ? null : `${token} is a font stack like Inter, Arial, sans-serif (got “${value}”).`
  return RADIUS.test(v) ? null : `radius is a pixel value like 4px (got “${value}”).`
}

/** A hex colour in its six-digit lower-case form (email clients read both; one form keeps them comparable). */
function canonical(token: string, value: string): string {
  const v = value.trim()
  if (!(EMAIL_COLOR_TOKENS as readonly string[]).includes(token)) return v
  const h = v.toLowerCase()
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h
}

/** Checks a set of email design values (throws the first problem); returns them canonical. */
export function checkEmailTokens(tokens: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(tokens)) {
    const problem = emailTokenProblem(k, v)
    if (problem) throw new Error(problem)
    out[k] = canonical(k, v)
  }
  return out
}

/**
 * The Brand with Marketing mail's design values on top: the Brand stays the base for every token
 * the email design does not set (Brand module = the source of truth, the email design only
 * narrows it for mail). A stored value that is no longer valid is an error, never skipped.
 */
export function withEmailDesign(brand: EmailBrand, design: Record<string, string>): EmailBrand {
  const values = checkEmailTokens(design)
  const names = Object.keys(values)
  if (names.length === 0) return brand
  return { ...brand, tokens: { ...brand.tokens, ...values }, emailDesign: names }
}

/** The app's own light tokens (src/routes/layout.css :root) — used when no brand set is active. */
export const APP_DEFAULT_TOKENS: Record<string, string> = {
  primary: '#111111',
  primaryForeground: '#ffffff',
  accent: '#e8e8e8',
  accentForeground: '#111111',
  background: '#e8ede5',
  surface: '#ffffff',
  foreground: '#111111',
  muted: '#f0f3f0',
  mutedForeground: '#6b6b6b',
  border: '#e2e2e2',
  font: "Inter, 'Helvetica Neue', Arial, sans-serif",
  headingFont: "Inter, 'Helvetica Neue', Arial, sans-serif",
  radius: '4px',
}

/** Token name in templates → the visual set's CSS custom property. */
const COLOR_VARS: Record<string, string> = {
  primary: '--primary',
  primaryForeground: '--primary-foreground',
  accent: '--accent',
  background: '--background',
  surface: '--card',
  foreground: '--foreground',
  muted: '--muted',
  mutedForeground: '--muted-foreground',
  border: '--border',
}

function hex(value: string | undefined): string | null {
  if (!value) return null
  const c = parse(value)
  return c ? formatHex(c) : null
}

/** The more readable of the brand's own dark and light text colours on `ground`. */
function inkOn(ground: string, candidates: string[]): string {
  const on = parseColor(ground, 'the accent')
  const ratio = (c: string) => contrastRatio(parseColor(c, 'text on the accent'), on)
  return candidates.reduce((best, c) => (ratio(c) > ratio(best) ? c : best))
}

/**
 * Resolves a visual set's css variables into email-safe tokens. An active set
 * always carries every colour role (REQUIRED_VISUAL_ROLES), so a missing or
 * unreadable colour is an error, never a quiet substitute. Fonts and radius
 * are taken when the set declares them.
 */
export function emailBrandFromCssVars(cssVars: Record<string, string> | null, companyName: string | null): EmailBrand {
  if (!cssVars) return { source: 'app_default', companyName, tokens: { ...APP_DEFAULT_TOKENS } }
  const tokens: Record<string, string> = { ...APP_DEFAULT_TOKENS }
  for (const [name, cssVar] of Object.entries(COLOR_VARS)) {
    const v = hex(cssVars[cssVar])
    if (!v) throw new Error(`The active brand set has no readable ${cssVar} colour (got ${JSON.stringify(cssVars[cssVar] ?? null)})`)
    tokens[name] = v
  }
  // The text colour on the accent is optional in a visual set: without one, the brand's own ink that reads best on it.
  tokens.accentForeground = hex(cssVars['--accent-foreground']) ?? inkOn(tokens.accent!, [tokens.foreground!, tokens.primaryForeground!, tokens.surface!])
  tokens.font = emailFontStack('--font-sans', cssVars['--font-sans']) ?? tokens.font!
  tokens.headingFont = emailFontStack('--font-display', cssVars['--font-display']) ?? tokens.font
  const radius = cssVars['--radius']?.trim()
  if (radius) tokens.radius = radius.endsWith('rem') ? `${Math.round(parseFloat(radius) * 16)}px` : radius
  return { source: 'visual_set', companyName, tokens }
}

/** `brand.<token>` placeholder values (plus brand.companyName). */
export function brandValues(brand: EmailBrand): Record<string, string> {
  const out: Record<string, string> = brand.companyName ? { 'brand.companyName': brand.companyName } : {}
  for (const [k, v] of Object.entries(brand.tokens)) out[`brand.${k}`] = v
  return out
}
