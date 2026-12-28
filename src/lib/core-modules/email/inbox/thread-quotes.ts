import { parseHTML } from 'linkedom'

/**
 * Quoted history in a printed thread (wish cd8d6a31): a reply usually carries the mail it answers once
 * more at its end. That copy is left out of the printout only when it is, character for character
 * (white space and quote marks aside), a text that an earlier printed mail already shows; the place says
 * which one. Everything else stays: quotes with answers under them, quotes of mail that is not in this
 * thread, quotes somebody changed. Comparison only; nothing here guesses what a text means.
 */

/** A mail's text reduced to what is compared: no white space, no quote marks. */
const bare = (text: string) => text.replace(/[\s>\u00a0\u200b\u00ad\ufeff]+/g, '')

/** What an earlier mail shows, in every form a quote of it can have. */
export type PrintedMail = { number: number; texts: string[] }

export function printedTexts(textBody: string | null, html: string | null): string[] {
  const out = [bare(textBody ?? ''), html === null ? '' : bare(visibleText(html))]
  return out.filter((t) => t !== '')
}

function documentOf(html: string) {
  return parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`).document
}

function visibleText(html: string): string {
  const doc = documentOf(html)
  for (const s of doc.querySelectorAll('style')) s.remove()
  return doc.body.textContent ?? ''
}

/** The newest earlier mail that shows this quoted text; null = none does. */
function shownBefore(quoted: string, earlier: PrintedMail[]): number | null {
  const q = bare(quoted)
  if (q === '') return null
  for (const mail of [...earlier].reverse()) if (mail.texts.some((t) => t.includes(q))) return mail.number
  return null
}

/** Plain text: the `>` lines the mail ends with. `shownIn` = the earlier mail that shows them (they are cut off then). */
export function foldTextQuote(text: string, earlier: PrintedMail[]): { text: string; shownIn: number | null } {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n')
  let start = lines.length
  while (start > 0 && (lines[start - 1]!.startsWith('>') || lines[start - 1]!.trim() === '')) start--
  const shownIn = shownBefore(lines.slice(start).join('\n'), earlier)
  return shownIn === null ? { text, shownIn } : { text: lines.slice(0, start).join('\n').trimEnd(), shownIn }
}

/** HTML: the last outermost <blockquote>, when nothing follows it. `note` is what stands in its place. */
export function foldHtmlQuote(html: string, earlier: PrintedMail[], note: (shownIn: number) => string): string {
  if (earlier.length === 0) return html
  const doc = documentOf(html)
  const outer = [...doc.querySelectorAll('blockquote')].filter((q) => !q.parentElement?.closest('blockquote'))
  const last = outer.at(-1)
  if (!last || last.querySelector('img') || followedByContent(last, doc.body)) return html
  const shownIn = shownBefore(textWithoutStyles(last), earlier)
  if (shownIn === null) return html
  const p = doc.createElement('p')
  p.setAttribute('style', 'margin:8px 0;color:#666;font-style:italic')
  p.textContent = note(shownIn)
  last.replaceWith(p)
  return doc.body.innerHTML
}

function textWithoutStyles(el: Element): string {
  const copy = el.cloneNode(true) as Element
  for (const s of copy.querySelectorAll('style')) s.remove()
  return copy.textContent ?? ''
}

function followedByContent(el: Element, root: Element): boolean {
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
    for (let n = at.nextSibling; n; n = n.nextSibling) {
      if (n.nodeType === 8 || n.nodeName === 'STYLE') continue
      if (bare(n.textContent ?? '') !== '') return true
      if (n.nodeType === 1 && (n.nodeName === 'IMG' || (n as Element).querySelector('img'))) return true
    }
  }
  return false
}
