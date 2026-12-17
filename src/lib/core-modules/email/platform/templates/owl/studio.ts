/**
 * Owl Studio document model — the client/server contract for the builder.
 *
 * An `OwlDoc` is a plain JSON envelope stored as the body of a template in
 * format `owl` (mail_templates.body): the shell HTML, an ordered list of
 * section fragments, the preheader, and slot values keyed by element id (or
 * slot name). It is the editable source of truth; templates/render.ts
 * compiles it on every preview and send.
 *
 * Free of server-only imports: Svelte components use it too.
 */
import type { OwlSlotValues } from './format'

export const OWL_DOC_VERSION = 'v1'

export type OwlSection = {
  /** Stable id unique within the document (inspector keys, reorder). */
  id: string
  /** Library key (starter) or design-component id, when known. */
  key: string
  /** Human label shown in the section list. */
  label: string
  /** Section fragment HTML (a `<table role="presentation">` root). */
  html: string
}

export type OwlDoc = {
  owl: 'v1'
  shell: string
  sections: OwlSection[]
  preheader?: string
  slotValues: OwlSlotValues
}

/**
 * The stored name of a section that came without one (the same default studio-server.ts
 * stores). Data in the template document, not interface text.
 */
export const DEFAULT_SECTION_NAME = 'Section'

export function parseOwlDoc(content: string | null | undefined): OwlDoc | null {
  if (!content?.trim()) return null
  try {
    const parsed = JSON.parse(content) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const doc = parsed as OwlDoc
    if (
      doc.owl !== OWL_DOC_VERSION ||
      typeof doc.shell !== 'string' ||
      !Array.isArray(doc.sections)
    ) {
      return null
    }
    const slotValues = doc.slotValues
    return {
      owl: OWL_DOC_VERSION,
      shell: doc.shell,
      sections: doc.sections
        .filter((s) => s && typeof s.id === 'string' && typeof s.html === 'string')
        .map((s) => ({
          id: s.id,
          key: typeof s.key === 'string' ? s.key : '',
          label: typeof s.label === 'string' && s.label ? s.label : s.key || DEFAULT_SECTION_NAME,
          html: s.html,
        })),
      preheader: typeof doc.preheader === 'string' ? doc.preheader : undefined,
      slotValues:
        slotValues && typeof slotValues === 'object' && !Array.isArray(slotValues)
          ? (slotValues as OwlSlotValues)
          : {},
    }
  } catch {
    return null
  }
}

export function serializeOwlDoc(doc: OwlDoc): string {
  return JSON.stringify(doc)
}

export function emptyOwlDoc(shell: string, preheader = ''): OwlDoc {
  return { owl: OWL_DOC_VERSION, shell, sections: [], preheader, slotValues: {} }
}

let sectionSeq = 0

export function newSectionId(): string {
  sectionSeq += 1
  return `sec_${Date.now().toString(36)}_${sectionSeq}`
}

/**
 * A `{{ name | "fallback" }}` inside an attribute value comes back from the
 * browser (the builder's DOMParser edits) and from linkedom with its quotes
 * written `&quot;`. Inside `{{ … }}` they are turned back into `"`, so the
 * placeholder reads as written (templates/variables.ts).
 */
export function unescapePlaceholderQuotes(text: string): string {
  return text.replace(/\{\{[^{}]*\}\}/g, (p) => p.replaceAll('&quot;', '"'))
}

/**
 * Every text of a doc that can hold {{ variables }}: the shell, each section,
 * the preheader and the text slot values. The variables a template expects
 * are read from these (templateVariables), and the renderer protects them
 * through the Owl pipeline (placeholders.ts).
 */
export function owlDocTexts(doc: OwlDoc): string[] {
  return [
    doc.shell,
    ...doc.sections.map((s) => s.html),
    doc.preheader ?? '',
    ...Object.values(doc.slotValues).filter((v): v is string => typeof v === 'string'),
  ].map(unescapePlaceholderQuotes)
}

/** The same doc with every text passed through `fn` (section ids, keys and labels untouched). */
export function mapOwlDocTexts(doc: OwlDoc, fn: (text: string) => string): OwlDoc {
  return {
    ...doc,
    shell: fn(doc.shell),
    sections: doc.sections.map((s) => ({ ...s, html: fn(s.html) })),
    preheader: doc.preheader === undefined ? undefined : fn(doc.preheader),
    slotValues: Object.fromEntries(
      Object.entries(doc.slotValues).map(([k, v]) => [k, typeof v === 'string' ? fn(v) : v]),
    ),
  }
}
