import type { ComposeFact, ComposeKind } from '../../decision-kinds'
import { UNSUBSCRIBE_VARIABLES } from '../templates/variables'
import type { LibraryGroup } from '../templates/owl/library'

/**
 * The order of an email the AI builds. The decision model answers what it is good at, one thing at a time (what kind
 * of email this is, which facts the request states); which sections follow from that, and in what order, is the
 * designer's work and stands here. So every email starts with the logo and one headline, says each thing once, asks
 * once and ends with one footer; and nothing is in it that would have to be made up (a quote, a date, figures).
 */

export type ComposeSection = { key: string; name: string; description: string; html: string; group?: LibraryGroup }

export type ComposeAnswers = {
  kind: ComposeKind
  facts: ReadonlySet<ComposeFact>
  /** How many pictures the person gave. */
  pictures: number
  /** One of the company's own sections the request calls for. */
  own: string | null
  /** The parts of the brand's email layout this email has something for (`optionalParts`). */
  parts: ReadonlySet<string>
}

type Html = Pick<ComposeSection, 'html'>
/** The email's one headline is its `h1`. */
export const hasHeadline = (s: Html) => /<h1[\s>]/i.test(s.html)
const hasLink = (s: Html) => s.html.includes('data-owl-slot-type="url"')
export const isFooterSection = (s: Html) => UNSUBSCRIBE_VARIABLES.some((v) => s.html.includes(v))

function layoutOf(library: ComposeSection[], layout: string[]): ComposeSection[] {
  return layout.map((key) => {
    const s = library.find((x) => x.key === key)
    if (!s) throw new Error(`The brand's email layout names the section “${key}”, which the library does not have`)
    return s
  })
}

/**
 * The parts of the brand's own layout that only belong in an email with something to say there: not the logo, the
 * headline, the running text (the first part after the headline), the button or the footer.
 */
export function optionalParts(library: ComposeSection[], layout: string[]): ComposeSection[] {
  const parts = layoutOf(library, layout)
  const text = parts.findIndex((s, i) => i > 0 && !hasHeadline(s) && !hasLink(s) && !isFooterSection(s))
  return parts.filter((s, i) => i > text && text > 0 && !hasHeadline(s) && !hasLink(s) && !isFooterSection(s))
}

/** The sections the company made itself that may join an email: no second headline, no second footer. */
export function ownSections(library: ComposeSection[], layout: string[]): ComposeSection[] {
  return library.filter((s) => (s.group === undefined || s.group === 'brand') && !layout.includes(s.key) && !hasHeadline(s) && !isFooterSection(s))
}

/** The email's sections, top to bottom. */
export function planEmail(library: ComposeSection[], layout: string[], a: ComposeAnswers): ComposeSection[] {
  const studio = (key: string) => {
    const s = library.find((x) => x.key === key)
    if (!s) throw new Error(`The section library has no “${key}”`)
    return s
  }
  const own = a.own ? [studio(a.own)] : []
  const facts = [
    ...(a.facts.has('numbers') ? [studio('numbers')] : []),
    ...(a.facts.has('quote') ? [studio('quote')] : []),
  ]
  const personal = a.kind === 'letter' || a.kind === 'invitation' || a.kind === 'welcome'
  const signOff = personal && a.facts.has('sender') ? [studio('sign-off')] : []
  const event = a.kind === 'invitation' && a.facts.has('date')

  // The brand's own layout is the email; what the request brings beyond it goes in before the button.
  if (layout.length > 0) {
    const parts = layoutOf(library, layout)
    const optional = new Set(optionalParts(library, layout).map((s) => s.key))
    // The first part may link its logo; after it, a part with a link and no headline is the button.
    const buttons = parts.filter((s, i) => i > 0 && hasLink(s) && !isFooterSection(s) && !hasHeadline(s))
    const kept = parts.filter((s) => !isFooterSection(s) && !buttons.includes(s) && (!optional.has(s.key) || a.parts.has(s.key)))
    const top = kept.findIndex(hasHeadline) + 1
    const pictures = a.pictures > 0 ? [studio('wide-picture')] : []
    return [
      ...kept.slice(0, top), ...pictures, ...kept.slice(top),
      ...(a.facts.has('points') ? [studio('steps')] : []), ...(a.pictures > 1 ? [studio('picture-text')] : []), ...facts, ...own,
      ...(event ? [studio('event')] : a.facts.has('action') ? buttons : []),
      ...signOff, footerOf(library, parts),
    ]
  }

  const letter = a.kind === 'letter'
  // The opener with a button of its own only where more follows it; a short email asks once, at its end.
  const buttonFirst = a.facts.has('action') && (a.kind === 'offer' || a.facts.has('points')) && a.kind !== 'invitation'
  const opener = letter ? null : a.pictures > 0 ? 'opener-picture' : buttonFirst ? 'opener' : 'opener-colour'
  const left = a.pictures - (letter ? 0 : 1)
  const stories = a.facts.has('points') && left >= 3
  const middle = [
    ...(letter || a.kind === 'invitation' || !a.facts.has('points') ? ['body-text'] : []),
    ...(a.facts.has('points') ? [stories ? 'articles' : 'steps'] : []),
    ...(!stories && left > 0 ? [letter ? 'wide-picture' : 'picture-text'] : []),
    ...(!stories && left > 1 ? [letter ? 'picture-text' : 'wide-picture'] : []),
  ]
  const ask = event ? 'event' : a.kind === 'offer' ? 'offer' : a.facts.has('action') && opener !== 'opener' ? 'button' : null
  return [
    studio('masthead'), ...(opener ? [studio(opener)] : []), ...middle.map(studio), ...facts, ...own, ...(ask ? [studio(ask)] : []), ...signOff,
    footerOf(library, []),
  ]
}

/** The brand layout's footer, else one the company saved, else the studio's. */
function footerOf(library: ComposeSection[], layout: ComposeSection[]): ComposeSection {
  const footer = layout.find(isFooterSection) ?? library.find((s) => s.group === undefined && isFooterSection(s)) ?? library.find((s) => s.key === 'footer')
  if (!footer) throw new Error('The section library has no footer')
  return footer
}
