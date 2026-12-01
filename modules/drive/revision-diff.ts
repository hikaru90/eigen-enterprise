/**
 * A line diff between two versions of a text file (Contribute d046cd3f: "diffs should be
 * visible"). Structure, no model: common head and tail are trimmed, the rest is a longest
 * common subsequence of lines. Unchanged runs are folded to `context` lines around each
 * change. A middle too large to compare line by line fails loud instead of guessing.
 */

export type DiffLine = { op: 'equal' | 'add' | 'remove'; text: string }
/** `skipped` = unchanged lines folded away between two changes (or at either end). */
export type DiffPart = DiffLine | { op: 'skip'; skipped: number }
export type TextDiff = { added: number; removed: number; parts: DiffPart[] }

/** The middle (after trimming the common head and tail) may be at most this many lines per side. */
export const DIFF_MAX_LINES = 4000

export class DiffTooLargeError extends Error {
  constructor(lines: number) {
    super(`The versions differ in more than ${DIFF_MAX_LINES} lines (${lines}); too large to compare line by line.`)
    this.name = 'DiffTooLargeError'
  }
}

const split = (s: string) => (s === '' ? [] : s.replace(/\r\n/g, '\n').split('\n'))

function lineOps(a: string[], b: string[]): DiffLine[] {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const am = a.slice(head, a.length - tail)
  const bm = b.slice(head, b.length - tail)
  if (am.length > DIFF_MAX_LINES || bm.length > DIFF_MAX_LINES) throw new DiffTooLargeError(Math.max(am.length, bm.length))

  // LCS lengths from the end: lcs[i][j] = LCS of am[i..] and bm[j..].
  const w = bm.length + 1
  const lcs = new Uint16Array((am.length + 1) * w)
  for (let i = am.length - 1; i >= 0; i--) {
    for (let j = bm.length - 1; j >= 0; j--) {
      lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!)
    }
  }
  const mid: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < am.length && j < bm.length) {
    if (am[i] === bm[j]) {
      mid.push({ op: 'equal', text: am[i]! })
      i++
      j++
    } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) mid.push({ op: 'remove', text: am[i++]! })
    else mid.push({ op: 'add', text: bm[j++]! })
  }
  while (i < am.length) mid.push({ op: 'remove', text: am[i++]! })
  while (j < bm.length) mid.push({ op: 'add', text: bm[j++]! })
  return [
    ...a.slice(0, head).map((text) => ({ op: 'equal' as const, text })),
    ...mid,
    ...a.slice(a.length - tail).map((text) => ({ op: 'equal' as const, text })),
  ]
}

export function diffText(before: string, after: string, context = 3): TextDiff {
  const ops = lineOps(split(before), split(after))
  const changed = ops.map((o) => o.op !== 'equal')
  const keep = ops.map((_, k) => {
    for (let d = -context; d <= context; d++) if (changed[k + d]) return true
    return false
  })
  const parts: DiffPart[] = []
  for (let k = 0; k < ops.length; k++) {
    if (keep[k]) {
      parts.push(ops[k]!)
      continue
    }
    const last = parts[parts.length - 1]
    if (last && last.op === 'skip') last.skipped++
    else parts.push({ op: 'skip', skipped: 1 })
  }
  return { added: ops.filter((o) => o.op === 'add').length, removed: ops.filter((o) => o.op === 'remove').length, parts }
}

/** The diff as unified-style text (+ / - / two spaces, "…" for folded lines): for the model and the CLI. */
export function diffAsText(d: TextDiff): string {
  return d.parts
    .map((p) => (p.op === 'skip' ? `… ${p.skipped} unchanged line${p.skipped === 1 ? '' : 's'}` : `${p.op === 'add' ? '+' : p.op === 'remove' ? '-' : ' '} ${p.text}`))
    .join('\n')
}
