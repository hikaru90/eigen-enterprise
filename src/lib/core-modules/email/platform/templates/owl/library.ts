/**
 * The Owl section library as the company sees it: Owlery's starters with the
 * email brand's colours, fonts and radius written in (so what the builder
 * shows in a section's styles is what the mail renders), and the doc a new
 * email starts as. Server only (linkedom).
 */
import { m } from '$lib/paraglide/messages.js'
import { UNSUBSCRIBE_VARIABLES } from '../variables'
import { OWL } from './format'
import { importNodes, parseDocument, parseFragment, serialize, walkElements, type Document } from './parser'
import { placeholderVault } from './placeholders'
import { gradientPinColor, normalizeHexColor, parseStyleDecls } from './style'
import { applyTokens } from './tokens'
import { NEW_EMAIL_SECTION_KEYS, OWL_BASE_LAYOUT, STARTERS, starterByKey, type StarterComponent } from './starters'
import { keyOwlSectionRoot } from './section-library'
import type { BrandEmail } from '../../design/brand-email'
import { designedSections, emailLayouts, GROUNDS, LOGO_PLACEHOLDER, SECTION_INSET, type EmailLayoutKey, type Ground, type SectionGroup } from './sections'
import { emptyOwlDoc, newSectionId, type OwlDoc } from './studio'

/**
 * After a token changed an element's `background-color`, its same-colour
 * gradient pin (dark-mode hardening) and its `bgcolor` attribute (Outlook)
 * must follow, or they keep painting the old colour.
 */
function syncBackgroundPins(doc: Document): void {
  for (const el of walkElements(doc)) {
    const decls = parseStyleDecls(el.getAttribute('style'))
    const bg = decls.find(([p]) => p === 'background-color')?.[1]
    if (!bg) continue
    const next = decls.map(([p, v]): [string, string] => {
      const pin = p === 'background-image' ? gradientPinColor(v) : null
      return pin && pin !== normalizeHexColor(bg) ? [p, `linear-gradient(${bg},${bg})`] : [p, v]
    })
    el.setAttribute('style', next.map(([p, v]) => `${p}:${v};`).join(''))
    const attr = el.getAttribute('bgcolor')
    if (attr && normalizeHexColor(attr) !== normalizeHexColor(bg)) el.setAttribute('bgcolor', bg)
  }
}

/** Writes the token values into the literals of a shell document or a section fragment. */
export function stampOwlTokens(html: string, tokens: Record<string, string>, kind: 'shell' | 'section'): string {
  const vault = placeholderVault([html])
  const safe = vault.protect(html)
  let out: string
  if (kind === 'shell') {
    const doc = parseDocument(safe)
    applyTokens(doc, { tokens })
    syncBackgroundPins(doc)
    out = serialize(doc)
  } else {
    const doc = parseDocument('<!DOCTYPE html><html><head></head><body></body></html>')
    importNodes(doc, parseFragment(safe), doc.body)
    applyTokens(doc, { tokens })
    syncBackgroundPins(doc)
    out = [...doc.body.childNodes].map((n) => serialize(n)).join('')
  }
  return vault.restore(out, (placeholder) => placeholder)
}

/**
 * Where a library section is listed: the design system's own parts first, then the designed ones by their place
 * in an email, last the plain building blocks (Owlery's starters).
 */
export type LibraryGroup = 'brand' | SectionGroup | 'simple'
export type LibrarySection = StarterComponent & { group: LibraryGroup }
export type OwlLibrary = { shell: StarterComponent; sections: LibrarySection[] }

/** What stands where a section shows the logo: a logo of the asset library, or (no `path`) the company's name. */
export type EmailLogo = { path: string | null; name: string }
const escapeAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
/** The company's logo in place of the stand-in. */
const withLogo = (html: string, logo: EmailLogo | null) =>
  logo?.path ? html.replace(`src="${LOGO_PLACEHOLDER}" alt="Logo"`, () => `src="${escapeAttr(logo.path!)}" alt="${escapeAttr(logo.name)}"`) : html

/** The shell in the brand, its card with the design system's corners. */
function shellOf(tokens: Record<string, string>, brand: BrandEmail | null): string {
  const html = stampOwlTokens(OWL_BASE_LAYOUT.html, tokens, 'shell')
  if (!brand?.cardRadius) return html
  const vault = placeholderVault([html])
  const doc = parseDocument(vault.protect(html))
  // The card is the one table with a width of its own; its cell paints the same ground, so both are rounded.
  const card = [...walkElements(doc)].find((el) => el.tagName.toLowerCase() === 'table' && parseStyleDecls(el.getAttribute('style')).some(([p]) => p === 'max-width'))
  const cell = card && [...walkElements(card)].find((el) => el.tagName.toLowerCase() === 'td')
  if (!card || !cell) throw new Error('The Owl base layout has no card to round')
  const add = (el: typeof card, css: string) => el.setAttribute('style', `${el.getAttribute('style') ?? ''}${css}`)
  add(card, `border-collapse:separate;overflow:hidden;border-radius:${brand.cardRadius}px;`)
  add(cell, `border-radius:${brand.cardRadius}px;`)
  return vault.restore(serialize(doc), (placeholder) => placeholder)
}

/** A part of the design system as a section: its texts start left, as it is drawn there (the mail frame centres what says nothing). */
function brandSection(s: StarterComponent, tokens: Record<string, string>): StarterComponent {
  const vault = placeholderVault([s.html])
  const doc = parseDocument('<!DOCTYPE html><html><head></head><body></body></html>')
  importNodes(doc, parseFragment(vault.protect(keyOwlSectionRoot(s.html, s.key))), doc.body)
  const root = doc.body.firstElementChild
  const style = root?.getAttribute('style') ?? ''
  if (root && !parseStyleDecls(style).some(([p]) => p === 'text-align')) root.setAttribute('style', `text-align:left;${style}`)
  // The words of its unsubscribe link can be typed like any other text, and said in the language of the email.
  for (const link of root ? [...walkElements(root)].filter((el) => el.tagName.toLowerCase() === 'a' && !el.hasAttribute(OWL.slot) && el.children.length === 0) : []) {
    const href = vault.restore(link.getAttribute('href') ?? '', (placeholder) => placeholder)
    if (!UNSUBSCRIBE_VARIABLES.some((v) => href.includes(v)) || !link.textContent?.trim()) continue
    const words = doc.createElement('span')
    words.setAttribute(OWL.slot, 'unsubscribe')
    words.setAttribute(OWL.slotType, 'text')
    words.setAttribute(OWL.slotLabel, m.email_seclabel_unsubscribe())
    const token = link.getAttribute('data-owl-token')
    const css = link.getAttribute('style')
    if (token) words.setAttribute('data-owl-token', token)
    if (css) words.setAttribute('style', css)
    words.textContent = link.textContent
    link.textContent = ''
    link.appendChild(words)
  }
  const html = vault.restore([...doc.body.childNodes].map((n) => serialize(n)).join(''), (placeholder) => placeholder)
  return { ...s, html: stampOwlTokens(html, tokens, 'section') }
}

/** The space left and right of a section's content (its first cell), in px; null when it names none. */
function insetOf(html: string): number | null {
  const cell = parseFragment(html).flatMap((n) => [...walkElements(n)]).find((el) => el.tagName.toLowerCase() === 'td')
  const padding = parseStyleDecls(cell?.getAttribute('style') ?? null).find(([p]) => p === 'padding')?.[1].split(/\s+/) ?? []
  const [top, right = top, , left = right] = padding
  return left && left === right && /^\d+px$/.test(left) ? Number.parseInt(left, 10) : null
}

/** The studio's sections stand on the same left edge as the brand's own parts, so both can be in one email. */
function insetLike(brand: BrandEmail | null): (html: string) => string {
  const insets = [...new Set([...(brand?.start ?? []), ...(brand?.sections ?? [])].map((s) => insetOf(s.html)).filter((x): x is number => x !== null))]
  const px = insets.length === 1 ? insets[0]! : null
  return (html) => (px === null ? html : html.replace(/(<td class="owl-pad" style="padding:)([^;"]+)/, (_all, before: string, padding: string) => before + padding.replaceAll(`${SECTION_INSET}px`, `${px}px`)))
}

/** The base layout and every library section, in the brand: the design system's own email parts first. */
export function owlLibrary(tokens: Record<string, string>, brand: BrandEmail | null = null, logo: EmailLogo | null = null): OwlLibrary {
  const inset = insetLike(brand)
  return {
    shell: { ...OWL_BASE_LAYOUT, html: shellOf(tokens, brand) },
    sections: [
      ...(brand?.sections ?? []).map((s) => ({ ...brandSection(s, tokens), group: 'brand' as const })),
      ...designedSections(logo && !logo.path ? escapeAttr(logo.name) : null).map((s) => ({ ...s, html: stampOwlTokens(withLogo(inset(s.html), logo), tokens, 'section') })),
      ...STARTERS.filter((s) => s.role === 'section').map((s) => ({ ...s, group: 'simple' as const, html: stampOwlTokens(s.html, tokens, 'section') })),
    ],
  }
}

/**
 * The grounds a section's box may stand on, by the design system's colour rules: a colour it keeps for one use (a
 * marker, a badge) is not offered as a background.
 */
export function offeredGrounds(tokens: Record<string, string>, brand: BrandEmail | null = null): Ground[] {
  const reserved = new Set((brand?.reservedColors ?? []).map(normalizeHexColor))
  return GROUNDS.filter((g) => tokens[g] && !reserved.has(normalizeHexColor(tokens[g])))
}

/** What a new email may start from: a layout, or `brand`, the design system's own email layout. */
export type NewEmailLayout = EmailLayoutKey | 'brand'

/** The sections of a layout, taken from the library. */
export function layoutSections(library: OwlLibrary, layout: EmailLayoutKey): LibrarySection[] {
  const found = emailLayouts().find((l) => l.key === layout)
  if (!found) throw new Error(`There is no email layout “${layout}”`)
  return found.sections.map((key) => {
    const s = library.sections.find((x) => x.key === key)
    if (!s) throw new Error(`The layout “${layout}” names the section “${key}”, which the library does not have`)
    return s
  })
}

/**
 * A new email from the layout chosen. Without a choice: the design system's email layout, or (without one) the
 * base layout with a heading, a paragraph, a button and the footer, in the brand.
 */
export function newOwlDoc(
  tokens: Record<string, string>,
  brand: BrandEmail | null = null,
  opts: { layout?: NewEmailLayout; logo?: EmailLogo | null } = {},
): OwlDoc {
  const doc = emptyOwlDoc(shellOf(tokens, brand), '')
  if (opts.layout && opts.layout !== 'brand') {
    for (const s of layoutSections(owlLibrary(tokens, brand, opts.logo ?? null), opts.layout)) doc.sections.push({ id: newSectionId(), key: s.key, label: s.name, html: s.html })
    return doc
  }
  if (brand && brand.start.length > 0) {
    for (const s of brand.start) doc.sections.push({ id: newSectionId(), key: s.key, label: s.name, html: brandSection(s, tokens).html })
    return doc
  }
  if (opts.layout === 'brand') throw new Error('The company’s design system has no email layout')
  for (const key of NEW_EMAIL_SECTION_KEYS) {
    const starter = starterByKey(key)
    if (!starter) throw new Error(`The Owl library has no "${key}" section`)
    doc.sections.push({ id: newSectionId(), key, label: starter.name, html: stampOwlTokens(starter.html, tokens, 'section') })
  }
  return doc
}
