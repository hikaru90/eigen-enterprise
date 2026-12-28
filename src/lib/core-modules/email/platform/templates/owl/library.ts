/**
 * The Owl section library as the company sees it: Owlery's starters with the
 * email brand's colours, fonts and radius written in (so what the builder
 * shows in a section's styles is what the mail renders), and the doc a new
 * email starts as. Server only (linkedom).
 */
import { importNodes, parseDocument, parseFragment, serialize, walkElements, type Document } from './parser'
import { placeholderVault } from './placeholders'
import { gradientPinColor, normalizeHexColor, parseStyleDecls } from './style'
import { applyTokens } from './tokens'
import { NEW_EMAIL_SECTION_KEYS, OWL_BASE_LAYOUT, STARTERS, starterByKey, type StarterComponent } from './starters'
import { keyOwlSectionRoot } from './section-library'
import type { BrandEmail } from '../../design/brand-email'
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

export type OwlLibrary = { shell: StarterComponent; sections: StarterComponent[] }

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
  const html = vault.restore([...doc.body.childNodes].map((n) => serialize(n)).join(''), (placeholder) => placeholder)
  return { ...s, html: stampOwlTokens(html, tokens, 'section') }
}

/** The base layout and every library section, in the brand: the design system's own email parts first. */
export function owlLibrary(tokens: Record<string, string>, brand: BrandEmail | null = null): OwlLibrary {
  return {
    shell: { ...OWL_BASE_LAYOUT, html: shellOf(tokens, brand) },
    sections: [
      ...(brand?.sections ?? []).map((s) => brandSection(s, tokens)),
      ...STARTERS.filter((s) => s.role === 'section').map((s) => ({ ...s, html: stampOwlTokens(s.html, tokens, 'section') })),
    ],
  }
}

/**
 * A new email: the design system's email layout, or (without one) the base layout with a heading, a
 * paragraph, a button and the footer, in the brand.
 */
export function newOwlDoc(tokens: Record<string, string>, brand: BrandEmail | null = null): OwlDoc {
  const doc = emptyOwlDoc(shellOf(tokens, brand), '')
  if (brand && brand.start.length > 0) {
    for (const s of brand.start) doc.sections.push({ id: newSectionId(), key: s.key, label: s.name, html: brandSection(s, tokens).html })
    return doc
  }
  for (const key of NEW_EMAIL_SECTION_KEYS) {
    const starter = starterByKey(key)
    if (!starter) throw new Error(`The Owl library has no "${key}" section`)
    doc.sections.push({ id: newSectionId(), key, label: starter.name, html: stampOwlTokens(starter.html, tokens, 'section') })
  }
  return doc
}
