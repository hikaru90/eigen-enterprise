// Test cache, line level (scripts/test-cache/README.md): which e2e files executed the lines a
// change touches. Pure: data in, data out. Line numbers are 1-based; a range is [first, last],
// inclusive; range lists are sorted and merged.

/** @typedef {[number, number]} Range */
/** @typedef {{ oldStart: number, oldCount: number, newStart: number, newCount: number }} Hunk */

/**
 * @param {Iterable<number>} lines
 * @returns {Range[]}
 */
export function toRanges(lines) {
  const sorted = [...new Set(lines)].sort((a, b) => a - b)
  /** @type {Range[]} */
  const out = []
  for (const l of sorted) {
    const last = out[out.length - 1]
    if (last && l === last[1] + 1) last[1] = l
    else out.push([l, l])
  }
  return out
}

/**
 * @param {Range[]} ranges
 * @returns {Range[]}
 */
export function mergeRanges(ranges) {
  const sorted = ranges.map((r) => /** @type {Range} */ ([r[0], r[1]])).sort((a, b) => a[0] - b[0])
  /** @type {Range[]} */
  const out = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else out.push(r)
  }
  return out
}

/**
 * @param {Range[]} ranges sorted, merged
 * @param {number} line
 */
export function inRanges(ranges, line) {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [a, b] = ranges[mid]
    if (line < a) hi = mid - 1
    else if (line > b) lo = mid + 1
    else return true
  }
  return false
}

/**
 * The first line both range lists cover, or null.
 * @param {Range[]} a sorted, merged
 * @param {Range[]} b sorted, merged
 * @returns {number | null}
 */
export function rangesIntersect(a, b) {
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0])
    const hi = Math.min(a[i][1], b[j][1])
    if (lo <= hi) return lo
    if (a[i][1] < b[j][1]) i++
    else j++
  }
  return null
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * A git path as the diff header prints it: `b/src/x.ts` or `"b/src/my file.ts"` (C-quoted).
 * @param {string} raw
 * @returns {string}
 */
function diffPath(raw) {
  const s = raw.trim()
  /** @type {string} */
  const unq = s.startsWith('"') ? JSON.parse(s) : s
  return unq.replace(/^[ab]\//, '')
}

/**
 * The hunks of `git diff -U0 --no-renames <base>`: per changed file (its path on the new side,
 * or the old side when deleted), the old/new line spans of each hunk. A file that changed
 * without line hunks (binary, mode only) maps to [].
 * @param {string} text
 * @returns {Record<string, Hunk[]>}
 */
export function parseZeroContextDiff(text) {
  /** @type {Record<string, Hunk[]>} */
  const out = {}
  /** @type {string | null} */
  let file = null
  /** @type {string | null} */
  let oldPath = null
  /** lines of the current hunk's body still to read */
  let oldLeft = 0
  let newLeft = 0
  for (const line of text.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('-')) oldLeft--
      else if (line.startsWith('+')) newLeft--
      else if (!line.startsWith('\\')) throw new Error(`lines: a -U0 hunk body line without -/+: ${JSON.stringify(line)}`)
      continue
    }
    if (line.startsWith('\\')) continue // "\ No newline at end of file"
    if (line.startsWith('diff --git ')) {
      // The new-side path, from `diff --git a/x b/x`: both halves are the same path without renames.
      const rest = line.slice('diff --git '.length)
      const half = rest.startsWith('"') ? rest.slice(rest.indexOf('" "') + 2) : rest.slice(rest.length / 2 + 0.5)
      file = diffPath(half)
      oldPath = null
      out[file] = []
      continue
    }
    if (file === null) continue
    if (line.startsWith('--- ')) {
      oldPath = line.slice(4).trim() === '/dev/null' ? null : diffPath(line.slice(4))
      continue
    }
    if (line.startsWith('+++ ')) {
      const next = line.slice(4).trim() === '/dev/null' ? oldPath : diffPath(line.slice(4))
      if (next && next !== file) {
        delete out[file]
        file = next
        out[file] = []
      }
      continue
    }
    if (line.startsWith('@@')) {
      const m = HUNK.exec(line)
      if (!m) throw new Error(`lines: cannot read the hunk header ${JSON.stringify(line)}`)
      const hunk = {
        oldStart: Number(m[1]),
        oldCount: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
      }
      out[file].push(hunk)
      oldLeft = hunk.oldCount
      newLeft = hunk.newCount
    }
  }
  return out
}

/**
 * The old-side lines a hunk touches. A pure insertion after line L touches L and L+1, the code
 * around the insertion point (line 1 for an insertion at the top).
 * @param {Hunk} h
 * @returns {Range[]}
 */
export function hunkLines(h) {
  if (h.oldCount > 0) return [[h.oldStart, h.oldStart + h.oldCount - 1]]
  if (h.oldStart === 0) return [[1, 1]]
  return [[h.oldStart, h.oldStart + 1]]
}

/**
 * One file's hunks, by what their old lines are:
 *  - fn: lines inside a function (`fnLines`); only a test that executed one can be affected;
 *  - importOnly: hunks whose old lines are all import declarations and whose new lines are too
 *    (`newImportLines`, the imports of the file as it is now); they select nothing by themselves;
 *  - moduleLevel: every other line (module-level code, blank lines and comments between
 *    functions, an import replaced by other code).
 * Without `newImportLines` no hunk is import-only.
 * @param {{ hunks: Hunk[], fnLines: Range[], importLines: Range[], newImportLines?: Range[] }} input
 * @returns {{ fn: Range[], moduleLevel: Range[], importOnly: Range[] }}
 */
export function classifyHunks({ hunks, fnLines, importLines, newImportLines }) {
  const fn = mergeRanges(fnLines)
  const imports = mergeRanges(importLines)
  const newImports = newImportLines ? mergeRanges(newImportLines) : null
  /** @type {number[]} */
  const fnOut = []
  /** @type {number[]} */
  const moduleOut = []
  /** @type {number[]} */
  const importOut = []
  for (const h of hunks) {
    const old = []
    for (const [a, b] of hunkLines(h)) for (let l = a; l <= b; l++) old.push(l)
    const newAllImports =
      newImports !== null &&
      Array.from({ length: h.newCount }, (_, i) => h.newStart + i).every((l) => inRanges(newImports, l))
    if (newAllImports && old.every((l) => inRanges(imports, l))) {
      importOut.push(...old)
      continue
    }
    for (const l of old) (inRanges(fn, l) ? fnOut : moduleOut).push(l)
  }
  return { fn: toRanges(fnOut), moduleLevel: toRanges(moduleOut), importOnly: toRanges(importOut) }
}

/**
 * Which e2e files executed a changed line.
 *  - tests: e2e file → why ("it ran src/x.svelte:42"), for function-line hunks it executed;
 *  - moduleLevel / importOnly: the other hunks per file (classifyHunks), for the caller's rule;
 *  - unmapped: changed files without line data (never loaded, css, json, assets, binary).
 * @param {{
 *   hunksByFile: Record<string, Hunk[]>,
 *   testLines: Record<string, Record<string, Range[]>>,
 *   fnLines: Record<string, Range[]>,
 *   importLines: Record<string, Range[]>,
 *   newImportLines: Record<string, Range[]>,
 * }} input
 */
export function testsHitByLines({ hunksByFile, testLines, fnLines, importLines, newImportLines }) {
  /** @type {Record<string, string>} */
  const tests = {}
  /** @type {{ file: string, lines: Range[] }[]} */
  const moduleLevel = []
  /** @type {{ file: string, lines: Range[] }[]} */
  const importOnly = []
  /** @type {string[]} */
  const unmapped = []
  for (const file of Object.keys(hunksByFile).sort()) {
    const hunks = hunksByFile[file]
    if (!fnLines[file] || hunks.length === 0) {
      unmapped.push(file)
      continue
    }
    const c = classifyHunks({
      hunks,
      fnLines: fnLines[file],
      importLines: importLines[file] ?? [],
      newImportLines: newImportLines[file],
    })
    if (c.moduleLevel.length > 0) moduleLevel.push({ file, lines: c.moduleLevel })
    if (c.importOnly.length > 0) importOnly.push({ file, lines: c.importOnly })
    if (c.fn.length === 0) continue
    for (const [e2e, ran] of Object.entries(testLines)) {
      if (tests[e2e] || !ran[file]) continue
      const hit = rangesIntersect(mergeRanges(ran[file]), c.fn)
      if (hit !== null) tests[e2e] = `it ran ${file}:${hit}`
    }
  }
  return { tests, moduleLevel, importOnly, unmapped }
}
