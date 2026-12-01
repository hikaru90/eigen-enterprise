// Test cache, the git + file system part (scripts/test-cache/README.md).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { importSpecifiers, resolveChanges } from './derive.mjs'
import { parseZeroContextDiff } from './lines.mjs'
import { importLinesOf } from './source-lines.mjs'

export const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const common = path.resolve(root, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim())
/** Shared by every worktree, like the gate stamps. */
export const cacheDir = path.join(common, 'ee-gate', 'test-cache')

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

export function head() {
  return git(['rev-parse', 'HEAD']).trim()
}

/** True when nothing differs from HEAD, untracked files included: only then a green run vouches for HEAD. */
export function treeClean() {
  return git(['status', '--porcelain']).trim() === ''
}

export function isCommit(sha) {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`])
    return true
  } catch {
    return false
  }
}

/** Every file that differs between `base` and the working tree (both sides of a rename), untracked included. */
export function changedSince(base) {
  const lines = [
    ...git(['diff', '--name-only', '--no-renames', base]).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
  ]
  return [...new Set(lines.map((l) => l.trim()).filter(Boolean))].sort()
}

/** A file's content at `base`, or null when it is absent there. */
function showAt(base, file) {
  try {
    return execFileSync('git', ['show', `${base}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

/** A file's content in the working tree, or null when it is absent. */
function readNow(file) {
  const p = path.join(root, file)
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null
}

/** Source files that can name a message key (tracked and untracked, src/ and modules/). */
function messageSources() {
  return git(['ls-files', '-co', '--exclude-standard', '--', 'src', 'modules'])
    .split('\n')
    .filter((f) => /\.(svelte|[cm]?[jt]s)$/.test(f) && !f.startsWith('src/lib/paraglide/'))
    .map((file) => ({ file, text: readNow(file) ?? '' }))
}

/**
 * The changes since `base` as selection sees them (derive.mjs resolveChanges): release bumps,
 * reworded messages and additive migrations narrowed to the code they reach.
 * @param {string} base
 * @param {string[]} changed changedSince(base)
 */
export function resolveSince(base, changed) {
  return resolveChanges(changed, { before: (f) => showAt(base, f), now: readNow, sources: messageSources })
}

/**
 * For each e2e file, the repo files its test process imports, transitively (relative paths and
 * `$lib/…`; packages are the lockfile's business). Unresolvable relative imports fail loud.
 * @param {string[]} e2eFiles repo-relative
 * @returns {Record<string, string[]>}
 */
export function e2eTestDeps(e2eFiles) {
  const exts = ['', '.ts', '.js', '.mjs', '.cjs', '/index.ts', '/index.js']
  /** @type {Map<string, string[]>} */
  const direct = new Map()
  const importsOf = (file) => {
    if (direct.has(file)) return direct.get(file)
    const text = readNow(file) ?? ''
    const out = []
    for (const spec of importSpecifiers(text)) {
      let target
      if (spec.startsWith('.')) target = path.posix.join(path.posix.dirname(file), spec)
      else if (spec.startsWith('$lib/')) target = `src/lib/${spec.slice(5)}`
      else continue
      const hit = exts.map((e) => target + e).find((c) => fs.existsSync(path.join(root, c)) && fs.statSync(path.join(root, c)).isFile())
      if (!hit) throw new Error(`test-cache › e2e: ${file} imports ${spec}, which resolves to no file`)
      out.push(hit)
    }
    direct.set(file, out)
    return out
  }
  /** @type {Record<string, string[]>} */
  const result = {}
  for (const e2e of e2eFiles) {
    const seen = new Set()
    const queue = [...importsOf(e2e)]
    while (queue.length > 0) {
      const f = /** @type {string} */ (queue.shift())
      if (seen.has(f)) continue
      seen.add(f)
      // Follow code, not data: a .svelte/.json import is a leaf.
      if (/\.([cm]?[jt]s)$/.test(f)) queue.push(...importsOf(f))
    }
    result[e2e] = [...seen].sort()
  }
  return result
}

/**
 * What line selection needs for the changes since `base`: the zero-context hunks of every
 * changed file (working tree against `base`), plus one-line hunks at the lines naming a changed
 * message key in files that did not change themselves (their lines are the same on both sides),
 * and the import lines of each file as it is now.
 * @param {string} base
 * @param {Record<string, number[]>} messageLines resolveSince(...).messageLines
 */
export function linesSince(base, messageLines) {
  const hunks = parseZeroContextDiff(git(['diff', '-U0', '--no-renames', '--no-color', base]))
  for (const [file, lines] of Object.entries(messageLines)) {
    if (hunks[file]) continue
    hunks[file] = lines.map((l) => ({ oldStart: l, oldCount: 1, newStart: l, newCount: 1 }))
  }
  /** @type {Record<string, [number, number][]>} */
  const newImportLines = {}
  for (const file of Object.keys(hunks)) {
    const text = readNow(file)
    const lines = text == null ? null : importLinesOf(file, text)
    if (lines) newImportLines[file] = lines
  }
  return { hunks, newImportLines }
}

/** Where scripts/e2e.sh has Playwright write its JSON report. */
export const playwrightReport = path.join(common, 'ee-gate', 'playwright.json')

export function readState(suite) {
  const file = path.join(cacheDir, `${suite}.json`)
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function writeState(suite, state) {
  fs.mkdirSync(cacheDir, { recursive: true })
  const file = path.join(cacheDir, `${suite}.json`)
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(state)}\n`)
  fs.renameSync(`${file}.tmp`, file)
}

/** One line per suite run, for `npm run gate:times`. */
export function noteSelection({ suite, base, selected, total, reason }) {
  fs.mkdirSync(cacheDir, { recursive: true })
  const row = [process.env.EE_GATE_RUN ?? '', head().slice(0, 12), suite, base ? base.slice(0, 12) : '', selected, total, reason.replace(/\s+/g, ' ')]
  fs.appendFileSync(path.join(cacheDir, 'selections.tsv'), `${row.join('\t')}\n`)
}

export function readJsonl(dir, prefix) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.jsonl'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
}

/** Full run for everything: EE_GATE_FULL=1 (or `npm run push -- --full …`). */
export function forcedFull() {
  return process.env.EE_GATE_FULL === '1'
}
