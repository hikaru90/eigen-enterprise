import type { WikiSection } from './types'

/**
 * The wiki's page format (plan/phase-brain-wiki.md §3.2), owned by code: the model returns
 * sections as structured data, code renders and parses the Markdown and validates what the model
 * wrote. Format:
 *
 *   # <title>
 *
 *   ## <heading> {#<anchor>}
 *
 *   <markdown, links as [[slug]]>
 *
 *   Sources: [^<brain_item id>] [^<brain_item id>]
 */

export class WikiValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WikiValidationError'
  }
}

const ANCHOR = /^[a-z0-9][a-z0-9-]{0,63}$/
const SECTION_HEAD = /^## (.+) \{#([a-z0-9][a-z0-9-]{0,63})\}$/
const SOURCES = /^Sources:((?: \[\^[^\]\s]+\])+)$/
const LINK = /\[\[([^\]\s|]+)\]\]/g

export function renderSection(s: WikiSection): string {
  return [`## ${s.heading} {#${s.anchor}}`, '', s.text.trim(), '', `Sources: ${s.cites.map((id) => `[^${id}]`).join(' ')}`].join('\n')
}

export function renderPage(title: string, sections: readonly WikiSection[]): string {
  return [`# ${title}`, ...sections.map(renderSection)].join('\n\n') + '\n'
}

/** Parses a body this module rendered; throws on anything else (the store holds only rendered pages). */
export function parsePage(body: string): { title: string; sections: WikiSection[] } {
  const lines = body.replace(/\n+$/, '').split('\n')
  const first = lines[0] ?? ''
  if (!first.startsWith('# ')) throw new WikiValidationError('A wiki page starts with "# <title>".')
  const sections: WikiSection[] = []
  let current: { anchor: string; heading: string; lines: string[] } | null = null
  const close = () => {
    if (!current) return
    const body = current.lines.join('\n').trim().split('\n')
    const last = body.at(-1) ?? ''
    const m = SOURCES.exec(last)
    if (!m) throw new WikiValidationError(`Section "${current.anchor}" has no Sources line.`)
    const cites = [...m[1]!.matchAll(/\[\^([^\]\s]+)\]/g)].map((x) => x[1]!)
    sections.push({ anchor: current.anchor, heading: current.heading, text: body.slice(0, -1).join('\n').trim(), cites })
  }
  for (const line of lines.slice(1)) {
    const head = SECTION_HEAD.exec(line)
    if (head) {
      close()
      current = { heading: head[1]!, anchor: head[2]!, lines: [] }
    } else if (current) current.lines.push(line)
    else if (line.trim() !== '') throw new WikiValidationError('Text before the first section.')
  }
  close()
  return { title: first.slice(2).trim(), sections }
}

/** Every `[[slug]]` the body links to, once, in order. */
export function pageLinks(body: string): string[] {
  return [...new Set([...body.matchAll(LINK)].map((m) => m[1]!))]
}

/** A title as a slug part: lower-case ascii words joined by dashes (structure, not meaning). */
export function slugPart(title: string): string {
  const part = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  if (!part) throw new WikiValidationError(`"${title}" gives no slug.`)
  return part
}

export type SectionCheck = {
  /** Slugs a link may point to: existing pages plus pages created in the same run. */
  slugs: ReadonlySet<string>
  /** Intake item ids the section may cite: the items the model was given. */
  itemIds: ReadonlySet<string>
}

/** Validates one model-written section; throws WikiValidationError naming what is wrong. */
export function validateSection(s: WikiSection, check: SectionCheck): void {
  if (!ANCHOR.test(s.anchor)) throw new WikiValidationError(`Anchor "${s.anchor}" is not lower-case-with-dashes.`)
  if (!s.heading.trim() || /[\n\r]/.test(s.heading) || s.heading.includes('{#')) {
    throw new WikiValidationError(`Section "${s.anchor}": the heading must be one non-empty line.`)
  }
  if (!s.text.trim()) throw new WikiValidationError(`Section "${s.anchor}" is empty.`)
  for (const line of s.text.split('\n')) {
    if (/^#{1,2}\s/.test(line)) throw new WikiValidationError(`Section "${s.anchor}" contains a heading of level 1 or 2.`)
    if (/^Sources:/.test(line)) throw new WikiValidationError(`Section "${s.anchor}" writes its own Sources line.`)
  }
  for (const slug of pageLinks(s.text)) {
    if (!check.slugs.has(slug)) throw new WikiValidationError(`Section "${s.anchor}" links to [[${slug}]], which is no page.`)
  }
  if (s.cites.length === 0) throw new WikiValidationError(`Section "${s.anchor}" cites no source.`)
  for (const id of s.cites) {
    if (!check.itemIds.has(id)) throw new WikiValidationError(`Section "${s.anchor}" cites ${id}, which it was not given.`)
  }
}
