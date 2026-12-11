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

/** The base layout and every library section, in the brand. */
export function owlLibrary(tokens: Record<string, string>): OwlLibrary {
  return {
    shell: { ...OWL_BASE_LAYOUT, html: stampOwlTokens(OWL_BASE_LAYOUT.html, tokens, 'shell') },
    sections: STARTERS.filter((s) => s.role === 'section').map((s) => ({
      ...s,
      html: stampOwlTokens(s.html, tokens, 'section'),
    })),
  }
}

/** A new email: the base layout with a heading, a paragraph, a button and the footer, in the brand. */
export function newOwlDoc(tokens: Record<string, string>): OwlDoc {
  const doc = emptyOwlDoc(stampOwlTokens(OWL_BASE_LAYOUT.html, tokens, 'shell'), '')
  for (const key of NEW_EMAIL_SECTION_KEYS) {
    const starter = starterByKey(key)
    if (!starter) throw new Error(`The Owl library has no "${key}" section`)
    doc.sections.push({ id: newSectionId(), key, label: starter.name, html: stampOwlTokens(starter.html, tokens, 'section') })
  }
  return doc
}
