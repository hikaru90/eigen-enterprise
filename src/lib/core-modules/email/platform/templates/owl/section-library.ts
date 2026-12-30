/**
 * Saved sections (Owlery's saveOwlComponent / design components, server side): a section a
 * company saved from the builder is Owl section HTML whose root carries `data-owl-component`
 * = the saved section's id; every email that took it keeps that id as its section key. Reapplying
 * a changed saved section swaps its new HTML into those emails and carries each slot's value over
 * by slot name (element ids are minted afresh, so the email's other sections keep theirs).
 * Structure only (linkedom): no meaning is read from any text.
 */
import { OWL } from './format'
import { isOwlSectionHtml, prepareOwlSectionFragment } from './fragment'
import { importNodes, parseDocument, parseFragment, serialize, walkElements } from './parser'
import { slotsFromFragment } from './slots'
import type { OwlDoc, OwlSection } from './studio'

const BLANK = '<!DOCTYPE html><html><head></head><body></body></html>'

function fragmentDoc(html: string) {
  const doc = parseDocument(BLANK)
  importNodes(doc, parseFragment(html), doc.body)
  return doc
}

/** Why section HTML cannot be saved; null when it can. */
export function savedSectionProblem(html: string): string | null {
  const prepared = prepareOwlSectionFragment(html)
  if (!prepared) return 'The section has no HTML.'
  if (!isOwlSectionHtml(prepared)) return 'The section must be builder HTML (data-owl-slot, data-owl-component or data-owl-role annotations).'
  const doc = fragmentDoc(prepared)
  if (doc.body.children.length !== 1) return 'A section has exactly one root element (its table).'
  return null
}

/** Canonical section HTML keyed to a saved section: one root, marked as a section with this key. */
export function keyOwlSectionRoot(html: string, key: string): string {
  const prepared = prepareOwlSectionFragment(html)
  const doc = fragmentDoc(prepared)
  const root = doc.body.firstElementChild
  if (!root) throw new Error('The section has no root element')
  root.setAttribute(OWL.role, 'section')
  root.setAttribute(OWL.component, key)
  return [...doc.body.childNodes].map((n) => serialize(n)).join('')
}

/** Every `wN` element id in a piece of Owl HTML. */
export function owlIdsIn(html: string): Set<string> {
  const out = new Set<string>()
  for (const m of html.matchAll(/data-owl-id="([^"]+)"/g)) out.add(m[1]!)
  return out
}

/** The fragment with every element given a fresh `wN` id, above every id in `reserved` (which it extends). */
export function remintFragmentIds(html: string, reserved: Set<string>): string {
  let counter = 0
  for (const id of reserved) counter = Math.max(counter, Number(id.slice(1)) || 0)
  const doc = fragmentDoc(html)
  for (const el of walkElements(doc.body)) {
    if (el === doc.body) continue
    counter += 1
    const next = `w${counter}`
    el.setAttribute(OWL.id, next)
    reserved.add(next)
  }
  return [...doc.body.childNodes].map((n) => serialize(n)).join('')
}

/**
 * The doc with every element addressable: a section straight from the library carries no element ids, and words are
 * kept per element. Sections that have ids keep them.
 */
export function withElementIds(doc: OwlDoc): OwlDoc {
  const reserved = owlIdsIn(doc.shell)
  for (const s of doc.sections) for (const id of owlIdsIn(s.html)) reserved.add(id)
  return { ...doc, sections: doc.sections.map((s) => (owlIdsIn(s.html).size > 0 ? s : { ...s, html: remintFragmentIds(s.html, reserved) })) }
}

/** The sections of a doc taken from saved section `key`. */
export function sectionsUsing(doc: OwlDoc, key: string): OwlSection[] {
  return doc.sections.filter((s) => s.key === key)
}

/**
 * The doc with every section taken from saved section `key` replaced by `html` (fresh element
 * ids), each slot keeping its value by slot name. `replaced` counts the swapped sections.
 */
export function reapplySavedSection(doc: OwlDoc, key: string, html: string): { doc: OwlDoc; replaced: number } {
  if (!doc.sections.some((s) => s.key === key)) return { doc, replaced: 0 }
  const reserved = new Set<string>([...owlIdsIn(doc.shell)])
  for (const s of doc.sections) if (s.key !== key) for (const id of owlIdsIn(s.html)) reserved.add(id)
  const slotValues = { ...doc.slotValues }
  let replaced = 0
  const sections = doc.sections.map((s) => {
    if (s.key !== key) return s
    const byName = new Map<string, string | boolean>()
    for (const slot of slotsFromFragment(s.html)) {
      const value = slotValues[slot.owlId]
      if (value !== undefined) byName.set(slot.name, value)
      delete slotValues[slot.owlId]
    }
    const next = remintFragmentIds(html, reserved)
    for (const slot of slotsFromFragment(next)) {
      const value = byName.get(slot.name)
      if (value !== undefined) slotValues[slot.owlId] = value
    }
    replaced += 1
    return { ...s, html: next }
  })
  return { doc: { ...doc, sections, slotValues }, replaced }
}
