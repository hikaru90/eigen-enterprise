// Test cache, line level (scripts/test-cache/README.md): V8 block coverage of a module, mapped
// through the module's source map back to the original repo lines that executed inside
// functions. Used on the dev server (vite-e2e-deps.mjs) and for the browser (e2e-test.ts).
// Pure: the caller fetches sources and coverage.
//
// Not code of the module: its body and Vite's SSR wrapper around it (spanning the whole script),
// and the export getters Vite's SSR transform writes (`() => { try { return x } catch {} }`),
// which run whenever an importer reads a binding.
import { TraceMap, decodedMappings } from '@jridgewell/trace-mapping'
import { toRanges } from './lines.mjs'

/** @typedef {[number, number]} Range */
/** @typedef {{ startOffset: number, endOffset: number, count: number }} V8Range */
/** @typedef {{ functionName?: string, ranges: V8Range[] }} V8Function */
/**
 * Mapping points into repo files, in generated-offset order.
 * @typedef {{ source: string, files: string[], offs: Int32Array, file: Int32Array, line: Int32Array }} Prepared
 */

const MAP_URL = '//# sourceMappingURL=data:application/json;'
const GETTER = '() => { try { return '

/**
 * The source map a module carries inline (`//# sourceMappingURL=data:application/json;base64,…`,
 * the last one: Vite appends its own after any the code had), or null.
 * @param {string} source
 */
export function inlineSourceMap(source) {
  const at = source.lastIndexOf(MAP_URL)
  if (at < 0) return null
  const rest = source.slice(at + MAP_URL.length)
  const comma = rest.indexOf('base64,')
  if (comma < 0) return null
  const data = rest.slice(comma + 'base64,'.length).split(/\s/, 1)[0]
  return JSON.parse(Buffer.from(data, 'base64').toString('utf8'))
}

/**
 * @param {{ source: string, map: object, mapUrl: string, toRepoFile: (resolvedSource: string) => string | null }} input
 *   map: the module's source map (encoded or decoded mappings); mapUrl: where it lives (sources
 *   resolve against it); toRepoFile: a resolved source → repo-relative path, null when outside.
 * @returns {Prepared | null} null when no mapping points into the repo
 */
export function prepareScript({ source, map, mapUrl, toRepoFile }) {
  const tm = new TraceMap(/** @type {any} */ (map), mapUrl)
  const repo = tm.resolvedSources.map((s) => (s == null ? null : toRepoFile(s)))
  /** @type {string[]} */
  const files = []
  const fileIndex = repo.map((r) => {
    if (r == null) return -1
    let i = files.indexOf(r)
    if (i < 0) i = files.push(r) - 1
    return i
  })
  if (files.length === 0) return null
  const lineStarts = [0]
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) lineStarts.push(i + 1)
  const offs = []
  const file = []
  const line = []
  const decoded = decodedMappings(tm)
  for (let gl = 0; gl < decoded.length && gl < lineStarts.length; gl++) {
    for (const seg of decoded[gl]) {
      if (seg.length < 4) continue
      const f = fileIndex[/** @type {number} */ (seg[1])]
      if (f < 0) continue
      offs.push(lineStarts[gl] + seg[0])
      file.push(f)
      line.push(/** @type {number} */ (seg[2]) + 1)
    }
  }
  if (offs.length === 0) return null
  return { source, files, offs: Int32Array.from(offs), file: Int32Array.from(file), line: Int32Array.from(line) }
}

/**
 * The original lines that executed inside functions (`ran`), and the lines inside any
 * function the coverage lists, executed or not (`fn`; [] for a mapped file without any), per
 * repo file.
 * A line counts as executed when code mapped to it ran, or when it lies in a function, has no
 * mapping of its own and the nearest mapped line above or below it executed. Compilers leave
 * lines unmapped whose text still shapes what runs: Svelte's static attributes
 * (`data-slot="badge"`), the middle of a multi-line template literal; also comments and types.
 * @param {Prepared} p
 * @param {V8Function[]} functions this script's coverage
 * @returns {{ ran: Record<string, Range[]>, fn: Record<string, Range[]> }}
 */
export function scriptLines(p, functions) {
  const len = p.source.length
  /** @type {{ s: number, e: number, c: number, fi: number, ex: boolean }[]} */
  const ranges = []
  functions.forEach((f, fi) => {
    const r0 = f.ranges[0]
    const ex = (r0.startOffset <= 1 && r0.endOffset >= len - 1) || p.source.startsWith(GETTER, r0.startOffset)
    for (const r of f.ranges) ranges.push({ s: r.startOffset, e: r.endOffset, c: r.count, fi, ex })
  })
  ranges.sort((a, b) => a.s - b.s || b.e - a.e)

  const nFiles = p.files.length
  /** per file: line → bit flags (1 has a point, 2 executed point, 4 point in a function) */
  const flags = Array.from({ length: nFiles }, () => new Map())
  /** per function index, per file: [min line, max line] of its points */
  const spans = new Map()

  /** @type {typeof ranges} */
  const stack = []
  let ri = 0
  for (let k = 0; k < p.offs.length; k++) {
    const o = p.offs[k]
    while (ri < ranges.length && ranges[ri].s <= o) {
      while (stack.length > 0 && stack[stack.length - 1].e <= ranges[ri].s) stack.pop()
      stack.push(ranges[ri++])
    }
    while (stack.length > 0 && stack[stack.length - 1].e <= o) stack.pop()
    const f = p.file[k]
    const l = p.line[k]
    const m = flags[f]
    const top = stack[stack.length - 1]
    const inFn = top !== undefined && !top.ex
    const ran = inFn && top.c > 0
    m.set(l, (m.get(l) ?? 0) | 1 | (ran ? 2 : 0) | (inFn ? 4 : 0))
    if (inFn) {
      // The outermost function around the point owns its span.
      const owner = stack.find((r) => !r.ex)
      const key = /** @type {NonNullable<typeof owner>} */ (owner).fi * nFiles + f
      const span = spans.get(key)
      if (!span) spans.set(key, [f, l, l])
      else {
        if (l < span[1]) span[1] = l
        if (l > span[2]) span[2] = l
      }
    }
  }

  /** @type {Record<string, Range[]>} */
  const ran = {}
  /** @type {Record<string, Range[]>} */
  const fn = {}
  /** @type {number[][]} */
  const fnLines = Array.from({ length: nFiles }, () => [])
  for (const [f, a, b] of spans.values()) {
    // A line inside a function's span whose code all sits at module level was moved there by
    // the compiler (hoisted); it is not the function's.
    for (let l = a; l <= b; l++) {
      const fl = flags[f].get(l)
      if (fl === undefined || fl & 4) fnLines[f].push(l)
    }
  }
  for (let f = 0; f < nFiles; f++) {
    const m = flags[f]
    const lines = []
    for (const [l, fl] of m) if (fl & 2) lines.push(l)
    const mapped = [...m.keys()].sort((a, b) => a - b)
    let i = 0
    for (const l of fnLines[f]) {
      if (m.has(l)) continue
      while (i < mapped.length && mapped[i] < l) i++
      const above = i > 0 ? m.get(mapped[i - 1]) : 0
      const below = i < mapped.length ? m.get(mapped[i]) : 0
      if ((above & 2) || (below & 2)) lines.push(l)
    }
    if (lines.length > 0) ran[p.files[f]] = toRanges(lines)
    // Every file with mapped code gets an entry: [] says "all module level", not "no line data".
    fn[p.files[f]] = toRanges(fnLines[f])
  }
  return { ran, fn }
}
