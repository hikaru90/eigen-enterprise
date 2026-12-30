/**
 * What a person changes about a section beside its texts: its pictures, where its links go, the blocks it can hide.
 * Read from the section's HTML and the email's slot values. Browser only (DOMParser), like studio-client.ts.
 */
import { placeholderPattern } from '../variables'
import { OWL, type OwlSlotValues } from './format'
import { renderOwlMarkdown } from './markdown'

export type SectionPicture = { owlId: string; slot: boolean; src: string; alt: string; logo: boolean }
export type SectionLink = { owlId: string; slot: boolean; text: string; href: string }
export type SectionBlock = { owlId: string; label: string; shown: boolean }
export type SectionParts = { pictures: SectionPicture[]; links: SectionLink[]; blocks: SectionBlock[] }

/** An address that is only a variable (the unsubscribe link) is filled for every person: nothing to type there. */
const isVariable = (href: string) => href.replace(placeholderPattern(), '').trim() === '' && href.trim() !== ''

export function sectionParts(html: string, values: OwlSlotValues): SectionParts {
  const root = new DOMParser().parseFromString(html, 'text/html').body
  const out: SectionParts = { pictures: [], links: [], blocks: [] }
  for (const el of root.querySelectorAll(`[${OWL.id}]`)) {
    const owlId = el.getAttribute(OWL.id)!
    const name = el.getAttribute(OWL.slot)
    const type = el.getAttribute(OWL.slotType)
    const value = values[owlId] ?? (name ? values[name] : undefined)
    if (type === 'boolean' && name) out.blocks.push({ owlId, label: el.getAttribute(OWL.slotLabel) ?? name, shown: value !== false })
    if (el.tagName === 'IMG') {
      const slot = type === 'image'
      out.pictures.push({
        owlId,
        slot,
        src: slot && typeof value === 'string' ? value : (el.getAttribute('src') ?? ''),
        alt: el.getAttribute('alt') ?? '',
        logo: name?.startsWith('logo') ?? false,
      })
    }
    if (el.tagName === 'A') {
      const slot = type === 'url'
      const href = slot && typeof value === 'string' ? value : (el.getAttribute('href') ?? '')
      if (isVariable(href)) continue
      const inner = el.querySelector(`[${OWL.slot}]`)
      const words = inner ? values[inner.getAttribute(OWL.id) ?? ''] : undefined
      out.links.push({ owlId, slot, text: (typeof words === 'string' ? words : (el.textContent ?? '')).replace(/\s+/g, ' ').trim(), href })
    }
  }
  return out
}

/**
 * A section with this email's words, links and pictures written into it, for keeping it as the company's own: the
 * next email that takes it starts from what stands there now, not from the example.
 */
export function withSlotValues(html: string, values: OwlSlotValues): string {
  const doc = new DOMParser().parseFromString(`<div id="owl-values">${html}</div>`, 'text/html')
  const root = doc.getElementById('owl-values')
  if (!root) throw new Error('This section cannot be read')
  for (const el of [...root.querySelectorAll(`[${OWL.slot}]`)]) {
    const value = values[el.getAttribute(OWL.id) ?? ''] ?? values[el.getAttribute(OWL.slot)!]
    if (typeof value !== 'string') continue
    const type = el.getAttribute(OWL.slotType) ?? 'text'
    if (type === 'url') el.setAttribute('href', value)
    else if (type === 'image') el.setAttribute('src', value)
    else if (type === 'text') {
      const inner = renderOwlMarkdown(value, el.tagName)
      if (el.tagName === 'P' && /^<(p|ul|ol|blockquote|h[1-3])\b/i.test(inner)) {
        // Paragraphs cannot stand in a paragraph: the host becomes a block, as in the rendered email.
        const block = doc.createElement('div')
        for (const n of el.getAttributeNames()) block.setAttribute(n, el.getAttribute(n)!)
        block.innerHTML = inner
        el.replaceWith(block)
      } else el.innerHTML = inner
    }
  }
  return root.innerHTML
}
