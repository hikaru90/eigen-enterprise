// Test cache, line level (scripts/test-cache/README.md): the lines of a source file's import
// declarations, read with the language's own parser (TypeScript for .ts/.js, Svelte's for
// components). A change on those lines alone executes nothing new.
import { parse } from 'svelte/compiler'
import ts from 'typescript'
import { toRanges } from './lines.mjs'

/** @typedef {[number, number]} Range */

const SCRIPT = /\.(?:[cm]?[jt]sx?)$/

/**
 * @param {string} text
 * @returns {(offset: number) => number} 1-based line of an offset
 */
function lineOf(text) {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return (offset) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
}

/**
 * @param {string} file repo-relative (its extension picks the parser)
 * @param {string} text
 * @returns {Range[] | null} null for a file type this does not parse (css, json, …)
 */
export function importLinesOf(file, text) {
  const line = lineOf(text)
  /** @type {number[]} */
  const lines = []
  /** @param {number} a @param {number} b */
  const add = (a, b) => {
    for (let l = line(a); l <= line(Math.max(a, b - 1)); l++) lines.push(l)
  }
  if (file.endsWith('.svelte')) {
    const ast = parse(text, { modern: true })
    for (const script of [ast.module, ast.instance]) {
      for (const node of script?.content.body ?? []) {
        if (node.type === 'ImportDeclaration') add(/** @type {any} */ (node).start, /** @type {any} */ (node).end)
      }
    }
    return toRanges(lines)
  }
  if (SCRIPT.test(file)) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) || ts.isImportEqualsDeclaration(st)) add(st.getStart(sf), st.getEnd())
    }
    return toRanges(lines)
  }
  return null
}
