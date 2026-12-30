/**
 * Server-side Owl Studio helpers: compile an `OwlDoc` to final HTML (the
 * builder's live preview), heal canvas colours, and the element/section
 * extract/replace helpers whole-section edits use (Owlery's Pi edits; the in-editor AI
 * is the next round). Server only (linkedom).
 */
import { parseDocument, parseFragment, serialize, walkElements, type Element } from './parser'
import type { Document, Node } from 'linkedom'
import { applySlotValues, slotsFromFragment } from './slots'
import { resolveMarkdownLinkColors } from './markdown'
import { placeholderVault } from './placeholders'
import { OWL_BASE_LAYOUT } from './starters'
import { OWL } from './format'
import { gradientPinColor, normalizeHexColor, parseStyleDecls } from './style'
import { newSectionId, type OwlDoc, type OwlSection } from './studio'
import type { OwlIssue, OwlSlot, OwlSlotValues } from './format'
import { renderOwlDocHtml } from './render-doc'

export type OwlSectionSlots = Record<string, OwlSlot[]>

export type OwlCompilePreview = {
  html: string
  issues: OwlIssue[]
  sectionSlots: OwlSectionSlots
  /** Compiled fragment (inner section root) per section id — for thumbnails. */
  sectionHtml: Record<string, string>
}

/** Compiled section roots in document order (`data-owl-role="section"`). */
function compiledSectionRoots(html: string): Element[] {
  const doc = parseDocument(html)
  const roots: Element[] = []
  for (const el of walkElements(doc)) {
    if (el.getAttribute(OWL.role) === 'section') roots.push(el)
  }
  return roots
}

/** Map compiled section root outerHTML back to OwlDoc section ids (same order). */
export function extractSectionHtml(compiledHtml: string, sections: OwlSection[]): Record<string, string> {
  const roots = compiledSectionRoots(compiledHtml)
  const out: Record<string, string> = {}
  for (let i = 0; i < sections.length; i++) {
    const root = roots[i]
    if (root) out[sections[i].id] = root.toString()
  }
  return out
}

export function defaultOwlShell(): string {
  return OWL_BASE_LAYOUT.html
}

/** The content slots of each section (the builder's Content panel), keyed by section id. */
export function owlSectionSlots(doc: OwlDoc): OwlSectionSlots {
  const out: OwlSectionSlots = {}
  for (const section of doc.sections) out[section.id] = slotsFromFragment(section.html)
  return out
}

/**
 * Compose + compile an OwlDoc to delivery HTML (MJML-wrapped). Deterministic;
 * issues are returned alongside output, never thrown. Delegates the
 * compose→slots→compile→deliver pipeline to `renderOwlDocHtml` and augments
 * the result with preview-only section metadata.
 */
export async function compileOwlDoc(
  doc: OwlDoc,
  ctx: { tokens?: Record<string, string> } = {},
): Promise<OwlCompilePreview> {
  const { html, issues } = await renderOwlDocHtml(doc, ctx)
  return {
    html,
    issues,
    sectionSlots: owlSectionSlots(doc),
    sectionHtml: extractSectionHtml(html, doc.sections),
  }
}

export type OwlHealResult = {
  doc: OwlDoc
  healed: boolean
  note?: string
}

/** The canvas = the inner max-width table inside the shell root (mirrors studio-client). */
function findCanvasTableInDoc(doc: Document): Element | null {
  const shell = doc.querySelector(`[${OWL.role}="shell"]`)
  if (!shell) return null
  for (const table of shell.querySelectorAll('table')) {
    if (table === (shell as unknown as Element)) continue
    const style = table.getAttribute('style') ?? ''
    if (/max-width:\s*[\d.]+px/i.test(style)) return table as unknown as Element
  }
  const nested = shell.querySelector('table')
  return nested && nested !== (shell as unknown as Element) ? (nested as unknown as Element) : null
}

function styleDeclsOf(el: Element): Array<[string, string]> {
  return parseStyleDecls(el.getAttribute('style'))
}

function backgroundColorOf(el: Element): string | null {
  return styleDeclsOf(el).find(([p]) => p === 'background-color')?.[1] ?? el.getAttribute('bgcolor')
}

function setStyleDecls(el: Element, decls: Array<[string, string]>): void {
  if (decls.length) el.setAttribute('style', decls.map(([p, v]) => `${p}:${v};`).join(''))
  else el.removeAttribute('style')
}

/**
 * Remove `background-color` (and matching gradient pins) from a section
 * fragment wherever the color is in `colors`. Elements carrying
 * `data-owl-dark-style` are authored variant surfaces and keep their colors.
 * Server-side (linkedom) counterpart of studio-client's
 * `stripSectionBackgroundColors`.
 */
function stripSectionColorsInFragment(html: string, colors: ReadonlySet<string>): string {
  const wanted = new Set([...colors].map(normalizeHexColor))
  const doc = parseDocument(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`)
  let changed = false
  for (const el of walkElements(doc)) {
    if (el.hasAttribute('data-owl-dark-style')) continue
    const decls = styleDeclsOf(el)
    if (decls.length === 0) continue
    const kept = decls.filter(([p, v]) => {
      if (p === 'background-color') return !wanted.has(normalizeHexColor(v))
      const pin = p === 'background-image' ? gradientPinColor(v) : null
      if (pin) return !wanted.has(pin)
      return true
    })
    if (kept.length !== decls.length) {
      changed = true
      setStyleDecls(el, kept)
      if (!el.getAttribute('style')) el.removeAttribute('style')
    }
  }
  if (!changed) return html
  return [...(doc.body?.childNodes ?? [])].map((n) => serialize(n)).join('')
}

/**
 * Heal canvas background inconsistencies accumulated in saved docs:
 * gradient pins / bgcolor attributes / the inner canvas cell drifting away
 * from the canvas `background-color` (a stale white pin keeps rendering white
 * on top of a recolored canvas), and section backgrounds baked in by earlier
 * compiles (which made container edits invisible). Sections are stripped of
 * those canvas-matching colors so they inherit the container again.
 *
 * Idempotent: an already-consistent doc returns `healed: false`.
 */
export function healOwlDocCanvas(doc: OwlDoc): OwlHealResult {
  const shellDoc = parseDocument(doc.shell)
  const canvas = shellDoc ? findCanvasTableInDoc(shellDoc) : null
  if (!canvas) return { doc, healed: false }

  const canvasBg = backgroundColorOf(canvas)
  const declaredPin = styleDeclsOf(canvas).find(([p]) => p === 'background-image')?.[1]
  const pinColor = gradientPinColor(declaredPin)
  const bgAttr = canvas.getAttribute('bgcolor')
  const cell = canvas.querySelector('td') as Element | null
  const cellBg = cell ? backgroundColorOf(cell) : null

  const colors = new Set<string>()
  for (const value of [canvasBg, pinColor, bgAttr, cellBg]) {
    if (value) colors.add(normalizeHexColor(value))
  }

  let healed = false

  if (canvasBg) {
    if (pinColor && pinColor !== normalizeHexColor(canvasBg)) {
      setStyleDecls(
        canvas,
        styleDeclsOf(canvas).map(([p, v]) =>
          p === 'background-image' && gradientPinColor(v)
            ? ([p, `linear-gradient(${canvasBg},${canvasBg})`] as [string, string])
            : ([p, v] as [string, string]),
        ),
      )
      healed = true
    }
    if (bgAttr && normalizeHexColor(bgAttr) !== normalizeHexColor(canvasBg)) {
      canvas.setAttribute('bgcolor', canvasBg)
      healed = true
    }
    if (cell && cellBg && normalizeHexColor(cellBg) !== normalizeHexColor(canvasBg)) {
      const kept = styleDeclsOf(cell).filter(
        ([p, v]) => p !== 'background-color' && !(p === 'background-image' && gradientPinColor(v)),
      )
      setStyleDecls(cell, [...kept, ['background-color', canvasBg]])
      healed = true
    }
  }

  const sections = doc.sections.map((section) => {
    const html = stripSectionColorsInFragment(section.html, colors)
    if (html !== section.html) healed = true
    return html === section.html ? section : { ...section, html }
  })

  if (!healed) return { doc, healed: false }
  return {
    doc: { ...doc, shell: serialize(shellDoc), sections },
    healed: true,
    note: 'Fixed an inconsistent container background: removed a stale white overlay and baked-in section backgrounds so the container color applies everywhere. Save to keep the fix.',
  }
}

function extractSectionsFromHtml(html: string): OwlSection[] {
  const doc = parseDocument(html)
  const sections: OwlSection[] = []
  for (const el of walkElements(doc)) {
    if (el.getAttribute(OWL.component) && el.getAttribute(OWL.role) !== 'shell') {
      sections.push({
        id: newSectionId(),
        key: el.getAttribute(OWL.component) ?? '',
        label: el.getAttribute(OWL.component) ?? 'Section',
        html: el.toString(),
      })
    }
  }
  return sections
}

/**
 * Merge Pi-edited compiled email HTML back into an OwlDoc. Preserves section
 * ids when keys match by index; keeps shell, preheader, and slot values.
 */
export function mergeEditedHtmlIntoOwlDoc(doc: OwlDoc, editedHtml: string): OwlDoc {
  const extracted = extractSectionsFromHtml(editedHtml)
  if (extracted.length === 0) {
    throw new Error(
      'Edited HTML has no Owl sections. Pi must preserve data-owl-component and data-owl-role="section" on each section.',
    )
  }
  const sections = extracted.map((section, index) => {
    const prev = doc.sections[index]
    if (prev && prev.key === section.key) {
      return {
        ...section,
        id: prev.id,
        label: prev.label || section.label,
      }
    }
    return section
  })
  return { ...doc, sections }
}

/**
 * The doc with this email's words, links and pictures written into its sections instead of kept beside them, for an
 * edit that rewrites the HTML itself. Show/hide switches stay switches.
 */
export function withWordsWritten(doc: OwlDoc, tokens: Record<string, string> = {}): OwlDoc {
  const texts = Object.values(doc.slotValues).filter((v): v is string => typeof v === 'string')
  const vault = placeholderVault([...doc.sections.map((s) => s.html), ...texts])
  const left = { ...doc.slotValues }
  const sections = doc.sections.map((section) => {
    const parsed = parseDocument(`<!DOCTYPE html><html><head></head><body>${vault.protect(section.html)}</body></html>`)
    const values: OwlSlotValues = {}
    for (const el of walkElements(parsed.body as Element)) {
      const name = el.getAttribute(OWL.slot)
      const id = el.getAttribute(OWL.id)
      if (!name || !id || el.getAttribute(OWL.slotType) === 'boolean') continue
      const value = doc.slotValues[id] ?? doc.slotValues[name]
      if (typeof value !== 'string') continue
      values[id] = vault.protect(value)
      delete left[id]
      delete left[name]
    }
    if (Object.keys(values).length === 0) return section
    applySlotValues(parsed, values, resolveMarkdownLinkColors(tokens))
    const html = [...(parsed.body as Element).childNodes].map((n) => serialize(n)).join('')
    return { ...section, html: vault.restore(html, (placeholder) => placeholder) }
  })
  return { ...doc, sections, slotValues: left }
}

export type ComponentPiScope = 'element' | 'section'

export type ComponentPiFragment = {
  html: string
  name: string
  scope: ComponentPiScope
  inShell: boolean
  sectionId: string | null
}

function sectionContainsOwlId(sectionHtml: string, owlId: string): boolean {
  return sectionHtml.includes(`${OWL.id}="${owlId}"`)
}

/** Resolve the Owl section that owns `owlId`, or null when it lives in the shell. */
export function findSectionForOwlId(doc: OwlDoc, owlId: string): OwlSection | null {
  for (const section of doc.sections) {
    if (sectionContainsOwlId(section.html, owlId)) return section
  }
  return null
}

function findElementByOwlId(root: Element, owlId: string): Element | null {
  for (const el of walkElements(root)) {
    if (el.getAttribute(OWL.id) === owlId) return el
  }
  return null
}

/** Outer HTML of the element marked with `owlId` inside a section fragment. */
function elementOuterHtmlInFragment(fragmentHtml: string, owlId: string): string | null {
  const doc = parseDocument(`<!DOCTYPE html><html><head></head><body>${fragmentHtml}</body></html>`)
  const el = findElementByOwlId(doc.body as Element, owlId)
  return el ? serialize(el) : null
}

/** Outer HTML of the element marked with `owlId` inside a full shell document. */
function elementOuterHtmlInShell(shellHtml: string, owlId: string): string | null {
  const doc = parseDocument(shellHtml)
  if (!doc.body) return null
  const el = findElementByOwlId(doc.body as Element, owlId)
  return el ? serialize(el) : null
}

/**
 * Replace the element with `owlId` in a section fragment with `editedHtml`.
 * Re-attaches `data-owl-id` on the replacement root when Pi drops it.
 */
export function replaceElementInFragment(
  fragmentHtml: string,
  owlId: string,
  editedHtml: string,
): string | null {
  const doc = parseDocument(`<!DOCTYPE html><html><head></head><body>${fragmentHtml}</body></html>`)
  const el = findElementByOwlId(doc.body as Element, owlId)
  if (!el || !el.parentNode) return null

  const imported = importReplacementNodes(doc, editedHtml, owlId)
  if (!imported) return null

  const parent = el.parentNode
  for (const node of imported) parent.insertBefore(node, el)
  parent.removeChild(el)

  return [...doc.body.childNodes].map((node) => serialize(node)).join('')
}

/**
 * Replace the element with `owlId` in a full shell document with `editedHtml`.
 */
export function replaceElementInShell(
  shellHtml: string,
  owlId: string,
  editedHtml: string,
): string | null {
  const doc = parseDocument(shellHtml)
  if (!doc.body) return null
  const el = findElementByOwlId(doc.body as Element, owlId)
  if (!el || !el.parentNode) return null

  const imported = importReplacementNodes(doc, editedHtml, owlId)
  if (!imported) return null

  const parent = el.parentNode
  for (const node of imported) parent.insertBefore(node, el)
  parent.removeChild(el)

  const serialized = serialize(doc)
  return shellHtml.trim().toLowerCase().startsWith('<!doctype')
    ? serialized
    : serialized.replace(/^<!DOCTYPE html>\n?/i, '')
}

function importReplacementNodes(doc: Document, editedHtml: string, owlId: string): Node[] | null {
  const nodes = parseFragment(editedHtml.trim() || '<!-- empty -->')
  const imported = nodes.map((node) => doc.importNode(node, true))
  const first = imported.find((n) => (n as Element).tagName) as Element | undefined
  if (!first) return null
  if (!first.getAttribute(OWL.id)) first.setAttribute(OWL.id, owlId)
  return imported
}

/**
 * Extract the HTML fragment Pi should edit for a selected owl element.
 * - `element`: the selected element's outerHTML
 * - `section`: the whole section.html (or the element when it lives in the shell)
 */
export function extractComponentPiFragment(
  doc: OwlDoc,
  owlId: string,
  scope: ComponentPiScope,
): ComponentPiFragment {
  const section = findSectionForOwlId(doc, owlId)
  if (section) {
    if (scope === 'section') {
      return {
        html: section.html,
        name: section.label || section.key || 'Section',
        scope: 'section',
        inShell: false,
        sectionId: section.id,
      }
    }
    const html = elementOuterHtmlInFragment(section.html, owlId)
    if (!html) {
      throw new Error(`Element ${owlId} not found in section ${section.id}`)
    }
    return {
      html,
      name: section.label || section.key || 'Element',
      scope: 'element',
      inShell: false,
      sectionId: section.id,
    }
  }

  if (!doc.shell.includes(`${OWL.id}="${owlId}"`)) {
    throw new Error(`Element ${owlId} not found in the template`)
  }
  const html = elementOuterHtmlInShell(doc.shell, owlId)
  if (!html) {
    throw new Error(`Element ${owlId} not found in the shell`)
  }
  return {
    html,
    name: 'Shell element',
    scope: 'element',
    inShell: true,
    sectionId: null,
  }
}

/**
 * Patch Pi's edited fragment back into the OwlDoc without touching other sections.
 */
export function applyComponentPiEdit(
  doc: OwlDoc,
  owlId: string,
  scope: ComponentPiScope,
  editedHtml: string,
): OwlDoc {
  const section = findSectionForOwlId(doc, owlId)

  if (section && scope === 'section') {
    return applySectionPiEdit(doc, section.id, editedHtml)
  }

  if (section) {
    const next = replaceElementInFragment(section.html, owlId, editedHtml)
    if (!next) {
      throw new Error(`Could not patch element ${owlId} in section ${section.id}`)
    }
    return {
      ...doc,
      sections: doc.sections.map((s) => (s.id === section.id ? { ...s, html: next } : s)),
    }
  }

  const nextShell = replaceElementInShell(doc.shell, owlId, editedHtml)
  if (!nextShell) {
    throw new Error(`Could not patch element ${owlId} in the shell`)
  }
  return { ...doc, shell: nextShell }
}

/** Extract a whole section for Pi (by section id). */
export function extractSectionPiFragment(doc: OwlDoc, sectionId: string): ComponentPiFragment {
  const section = doc.sections.find((s) => s.id === sectionId)
  if (!section) {
    throw new Error(`Section ${sectionId} not found in the template`)
  }
  return {
    html: section.html,
    name: section.label || section.key || 'Section',
    scope: 'section',
    inShell: false,
    sectionId: section.id,
  }
}

/** Replace one section's HTML after a whole-component Pi edit. */
export function applySectionPiEdit(doc: OwlDoc, sectionId: string, editedHtml: string): OwlDoc {
  if (!doc.sections.some((s) => s.id === sectionId)) {
    throw new Error(`Section ${sectionId} not found in the template`)
  }
  return {
    ...doc,
    sections: doc.sections.map((s) =>
      s.id === sectionId ? { ...s, html: editedHtml.trim() || s.html } : s,
    ),
  }
}
