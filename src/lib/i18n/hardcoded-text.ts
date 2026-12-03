import { parse } from 'svelte/compiler'

/**
 * Finds person-visible text written straight into a Svelte template instead of
 * going through Paraglide (`m.key()`): text nodes with letters outside `{…}`,
 * and string literals on the attributes people read (aria-label, placeholder,
 * title). Structural only: the Svelte AST says where text sits; nothing here
 * judges what the text means.
 */
export type HardcodedText = {
  kind: 'text' | 'attribute'
  /** The attribute name for kind 'attribute'. */
  attribute?: string
  text: string
  line: number
}

export const READ_ATTRIBUTES: ReadonlySet<string> = new Set(['aria-label', 'placeholder', 'title'])

const LETTER = /\p{L}/u

type Node = {
  type: string
  start: number
  data?: string
  name?: string
  value?: unknown
  [key: string]: unknown
}

function lineAt(source: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < source.length; i++) if (source[i] === '\n') line++
  return line
}

function visit(node: unknown, onNode: (n: Node) => boolean): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) visit(child, onNode)
    return
  }
  const n = node as Node
  if (typeof n.type === 'string' && !onNode(n)) return
  for (const [key, value] of Object.entries(n)) {
    if (key === 'parent' || key === 'metadata') continue
    if (value && typeof value === 'object') visit(value, onNode)
  }
}

/**
 * @param allow exact trimmed strings that stay as written (brand names, symbols).
 */
export function findHardcodedText(source: string, allow: ReadonlySet<string> = new Set()): HardcodedText[] {
  const ast = parse(source, { modern: true })
  const found: HardcodedText[] = []
  const keep = (text: string) => LETTER.test(text) && !allow.has(text)

  visit(ast.fragment, (node) => {
    // Code inside <style> or <script> elements in markup is not template text.
    if (node.type === 'RegularElement' && (node.name === 'style' || node.name === 'script')) return false
    if (node.type === 'Text' && typeof node.data === 'string') {
      const text = node.data.replace(/\s+/g, ' ').trim()
      if (keep(text)) found.push({ kind: 'text', text, line: lineAt(source, node.start) })
      return true
    }
    if (node.type === 'Attribute' && typeof node.name === 'string' && READ_ATTRIBUTES.has(node.name)) {
      const parts = Array.isArray(node.value) ? (node.value as Node[]) : []
      for (const part of parts) {
        if (part.type !== 'Text' || typeof part.data !== 'string') continue
        const text = part.data.replace(/\s+/g, ' ').trim()
        if (keep(text)) {
          found.push({ kind: 'attribute', attribute: node.name, text, line: lineAt(source, part.start) })
        }
      }
      return false
    }
    // Other attributes (class, href, component props) carry code, not read text.
    if (node.type === 'Attribute') return false
    return true
  })
  return found
}
