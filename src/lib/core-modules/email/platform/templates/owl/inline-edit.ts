/**
 * Typing straight into the email in the builder: which text a click means, that text as its author wrote it (with its
 * `{{ variables }}`), and what was typed back as Markdown (a slot's value) or as the element's own HTML (a text
 * without a slot). Browser only; the elements live in the preview iframe's realm, so nothing here uses instanceof.
 */
import { OWL } from './format'
import { renderOwlMarkdown, isInlineMarkdownHost } from './markdown'
import { placeholderPattern } from '../variables'

const INLINE = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'SPAN', 'BR', 'CODE', 'SUP', 'SUB', 'SMALL', 'IMG', 'FONT'])
/** A span the email came with; every other one is the browser's own while typing and goes again. */
const KEEP = 'data-owl-keep'

const isTextSlot = (el: Element) => el.hasAttribute(OWL.slot) && (el.getAttribute(OWL.slotType) ?? 'text') === 'text'
const hasOwnText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue ?? '').trim() !== '')
const onlyInline = (el: Element) => [...el.querySelectorAll('*')].every((c) => INLINE.has(c.tagName))

/** The text a click at `target` means: its slot, else the outermost element that is only running text. */
export function textHostOf(target: Element): HTMLElement | null {
  const slot = target.closest(`[${OWL.slot}]`)
  if (slot && isTextSlot(slot)) return slot as HTMLElement
  // A click beside a button's words still means its words.
  const link = target.closest('a')
  const inLink = link ? [...link.querySelectorAll(`[${OWL.slot}]`)].filter(isTextSlot) : []
  if (inLink.length === 1) return inLink[0] as HTMLElement
  let host: Element | null = null
  for (let el: Element | null = target; el && el.hasAttribute(OWL.id) && onlyInline(el); el = el.parentElement) {
    if (isTextSlot(el)) return el as HTMLElement
    if (hasOwnText(el)) host = el
  }
  return host as HTMLElement | null
}

/** The text as written, for editing: the slot's Markdown as HTML, or the element's own HTML. */
export function editableSource(tag: string, own: string, value: string | undefined): string {
  return value === undefined ? own : renderOwlMarkdown(value, tag)
}

/** Characters Markdown would read as formatting stay what was typed; a placeholder stays whole. */
function escapeText(text: string): string {
  let out = ''
  let at = 0
  const plain = (s: string) => s.replace(/[\\`*_[\]<~]/g, '\\$&')
  for (const hit of text.matchAll(placeholderPattern())) {
    out += plain(text.slice(at, hit.index)) + hit[0]
    at = hit.index + hit[0].length
  }
  return out + plain(text.slice(at))
}

/** Marks go tight around the words: "**bold** next", never "**bold **next". */
function marked(text: string, mark: string): string {
  const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!
  return core ? `${before}${mark}${core}${mark}${after}` : text
}

function inlineOf(node: Node): string {
  if (node.nodeType === 3) return escapeText((node.nodeValue ?? '').replace(/[\s\u00a0]+/g, ' '))
  if (node.nodeType !== 1) return ''
  const el = node as Element
  const inner = () => [...el.childNodes].map(inlineOf).join('')
  switch (el.tagName) {
    case 'BR':
      return '\n'
    case 'B':
    case 'STRONG':
      return marked(inner(), '**')
    case 'I':
    case 'EM':
      return marked(inner(), '*')
    case 'U':
      return `<u>${inner()}</u>`
    case 'CODE':
      return `\`${el.textContent ?? ''}\``
    case 'A': {
      const href = (el.getAttribute('href') ?? '').trim()
      const text = inner()
      if (!href || !text.trim()) return text
      return `[${text}](${/[\s()]/.test(href) ? `<${href}>` : href})`
    }
    case 'SPAN':
      return el.hasAttribute(KEEP) && el.getAttribute('style') ? `<span style="${el.getAttribute('style')!.replace(/"/g, "'")}">${inner()}</span>` : inner()
    default:
      return inner()
  }
}

/** Lines of one block: no spaces at their ends, a hard break between them, nothing a block parser would take for a list or heading. */
function linesOf(text: string, inlineHost: boolean): string {
  return text
    .split('\n')
    .map((l) => l.trim())
    .map((l) => (inlineHost ? l : l.replace(/^([#>+-]|\d+[.)])(?=\s|$)/, (m) => (m.length > 1 ? `${m.slice(0, -1)}\\${m.slice(-1)}` : `\\${m}`))))
    .join('  \n')
}

const listOf = (el: Element) =>
  [...el.children]
    .filter((c) => c.tagName === 'LI')
    .map((li, i) => `${el.tagName === 'OL' ? `${i + 1}.` : '-'} ${linesOf([...li.childNodes].map(inlineOf).join('').replace(/^\n+|\n+$/g, ''), false).replace(/\n/g, '\n  ')}`)
    .join('\n')

/** What stands in an edited text, as the Markdown its slot keeps. */
export function markdownOf(host: Element): string {
  const inlineHost = isInlineMarkdownHost(host.tagName)
  const blocks: string[] = []
  let run = ''
  const flush = () => {
    // Two line breaks in a row are a new paragraph, where the text can have paragraphs.
    const parts = run.replace(/^\s+|\s+$/g, '').split(inlineHost ? /(?!)/ : /[ ]*\n[ ]*(?:\n[ ]*)+/)
    for (const p of parts) if (p.trim()) blocks.push(linesOf(inlineHost ? p.replace(/[ ]*\n[\s]*/g, '\n') : p, inlineHost))
    run = ''
  }
  for (const node of host.childNodes) {
    const tag = node.nodeType === 1 ? (node as Element).tagName : ''
    if (tag === 'P' || tag === 'DIV') {
      flush()
      run = inlineOf(node)
      flush()
    } else if (tag === 'UL' || tag === 'OL') {
      flush()
      blocks.push(listOf(node as Element))
    } else if (/^H[1-3]$/.test(tag)) {
      flush()
      blocks.push(`${'#'.repeat(Number(tag[1]))} ${linesOf(inlineOf(node), true)}`)
    } else if (tag === 'BLOCKQUOTE') {
      flush()
      blocks.push(markdownOf(node as Element).split('\n').map((l) => `> ${l}`).join('\n'))
    } else run += inlineOf(node)
  }
  flush()
  return blocks.join(inlineHost ? '  \n' : '\n\n')
}

/** What stands in an edited text without a slot, as its own HTML: the browser's leftovers out, new links like the text. */
export function htmlOf(host: Element): string {
  const copy = host.cloneNode(true) as Element
  for (const span of [...copy.querySelectorAll('span, font')]) {
    if (span.hasAttribute(KEEP)) span.removeAttribute(KEEP)
    else if (!span.hasAttribute(OWL.id)) span.replaceWith(...span.childNodes)
  }
  for (const a of copy.querySelectorAll('a:not([style])')) a.setAttribute('style', 'color:inherit;text-decoration:underline;')
  while (copy.lastChild && (copy.lastChild as Element).tagName === 'BR') copy.lastChild.remove()
  return copy.innerHTML
}

export type TextEditResult = { changed: boolean; markdown: string; html: string }
export type TextEdit = {
  el: HTMLElement
  /** What stands there now, while typing goes on. */
  read: () => TextEditResult
  /** Bold for what is selected. */
  bold: () => void
  /** The address of the link the cursor is in, if any; remembers the selection for `link`. */
  linkAtCursor: () => string
  /** Links what was selected when `linkAtCursor` was asked (an empty address takes the link away). */
  link: (href: string) => void
  /** Back to the text as it was selected when `linkAtCursor` was asked. */
  resume: () => void
  /** Keeps the edit open while focus is in a field beside the email. */
  hold: (on: boolean) => void
  finish: () => void
}

/** Makes a text of the email typeable where it stands. `onend` hears once, with what was typed. */
export function editText(
  el: HTMLElement,
  o: { source: string; point?: { x: number; y: number }; oninput: () => void; onlink: () => void; onend: (r: TextEditResult) => void },
): TextEdit {
  const doc = el.ownerDocument
  const blocks = !isInlineMarkdownHost(el.tagName)
  el.innerHTML = o.source
  for (const span of el.querySelectorAll('span, font')) span.setAttribute(KEEP, '')
  const before = { markdown: markdownOf(el), html: htmlOf(el) }
  let held = false
  let over = false
  let range: Range | null = null

  const selection = () => doc.getSelection()
  const run = (command: string, value?: string) => {
    doc.execCommand('styleWithCSS', false, 'false')
    doc.execCommand(command, false, value)
    o.oninput()
  }
  function resume() {
    el.focus({ preventScroll: true })
    const s = selection()
    if (!range || !s) return
    s.removeAllRanges()
    s.addRange(range)
  }
  const lineBreak = () => doc.execCommand('insertLineBreak')

  function keydown(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      finish()
    } else if (e.key === 'Enter') {
      const at = selection()?.anchorNode
      const inList = blocks && (at?.nodeType === 1 ? (at as Element) : at?.parentElement)?.closest('li')
      if (inList) return
      e.preventDefault()
      lineBreak()
      o.oninput()
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      o.onlink()
    }
  }
  /** Pasted text takes the look of the email. */
  function paste(e: ClipboardEvent) {
    e.preventDefault()
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')
    text.split('\n').forEach((line, i) => {
      if (i > 0) lineBreak()
      if (line) doc.execCommand('insertText', false, line)
    })
    o.oninput()
  }
  const drop = (e: DragEvent) => e.preventDefault()
  function blur() {
    if (!held) finish()
  }
  function finish() {
    if (over) return
    over = true
    el.removeEventListener('keydown', keydown)
    el.removeEventListener('paste', paste)
    el.removeEventListener('drop', drop)
    el.removeEventListener('input', o.oninput)
    el.removeEventListener('blur', blur)
    const typed = read()
    el.removeAttribute('contenteditable')
    el.blur()
    o.onend(typed)
  }
  function read(): TextEditResult {
    const markdown = markdownOf(el)
    const html = htmlOf(el)
    return { changed: markdown !== before.markdown || html !== before.html, markdown, html }
  }

  el.setAttribute('contenteditable', 'true')
  el.addEventListener('keydown', keydown)
  el.addEventListener('paste', paste)
  el.addEventListener('drop', drop)
  el.addEventListener('input', o.oninput)
  el.focus({ preventScroll: true })
  el.addEventListener('blur', blur)
  placeCursor(el, o.point)

  return {
    el,
    read,
    bold: () => run('bold'),
    linkAtCursor() {
      const s = selection()
      range = s && s.rangeCount > 0 ? s.getRangeAt(0).cloneRange() : null
      const at = s?.anchorNode
      return (at?.nodeType === 1 ? (at as Element) : at?.parentElement)?.closest('a')?.getAttribute('href') ?? ''
    },
    resume,
    link(href) {
      resume()
      const s = selection()
      if (range && s) {
        const inside = (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement)?.closest('a')
        // With no words marked, the link the cursor is in is meant.
        if (range.collapsed && inside && el.contains(inside)) s.selectAllChildren(inside)
      }
      run(href ? 'createLink' : 'unlink', href || undefined)
    },
    hold: (on) => {
      held = on
    },
    finish,
  }
}

function placeCursor(el: HTMLElement, point: { x: number; y: number } | undefined) {
  const doc = el.ownerDocument as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  const s = doc.getSelection()
  if (!s) return
  const range = doc.createRange()
  const hit = point ? (doc.caretPositionFromPoint?.(point.x, point.y) ?? null) : null
  const old = point && !hit ? (doc.caretRangeFromPoint?.(point.x, point.y) ?? null) : null
  const node = hit?.offsetNode ?? old?.startContainer ?? null
  if (node && el.contains(node)) range.setStart(node, hit?.offset ?? old?.startOffset ?? 0)
  else {
    range.selectNodeContents(el)
    range.collapse(false)
  }
  s.removeAllRanges()
  s.addRange(range)
}
