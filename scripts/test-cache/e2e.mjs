#!/usr/bin/env node
// Test cache for browser e2e (scripts/test-cache/README.md), used by the release gate:
//   node scripts/test-cache/e2e.mjs            run what the changes reach, record it
//   node scripts/test-cache/e2e.mjs --dry-run  only print what it would run and why
// Every e2e file remembers the commit it last passed on (a clean tree). A file runs when the
// changes since ITS commit reach code its recorded run touched, so after a failed run only the
// failed files, and what the fix touched, run again. Each run records (EE_E2E_DEPS=1) what each
// file touched; files that passed are recorded even when others failed. Harness, toolchain and
// non-additive schema changes, code that runs at server start, a file never recorded and
// EE_GATE_FULL=1 run the file(s) they concern.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mergeE2eRun, passedE2eFiles, selectE2e, toE2eState } from './core.mjs'
import { mergeRanges } from './lines.mjs'
import { changedSince, e2eTestDeps, forcedFull, linesSince, head, isCommit, noteSelection, playwrightReport, readJsonl, readState, resolveSince, root, treeClean, writeState } from './lib.mjs'

const log = (m) => console.log(`test-cache › e2e: ${m}`)
const e2eDir = path.join(root, 'src', 'routes', 'e2e')
const allE2e = fs
  .readdirSync(e2eDir)
  .filter((f) => f.endsWith('.e2e.ts'))
  .map((f) => `src/routes/e2e/${f}`)
  .sort()

const startHead = head()
const state = toE2eState(readState('e2e'))

/** @type {Record<string, { changed: string[], global: string | null }>} */
const changesByBase = {}
/** @type {Record<string, ReturnType<typeof linesSince>>} */
const linesByBase = {}
for (const at of new Set(Object.values(state.files).map((r) => r.at))) {
  if (!isCommit(at)) continue
  const r = resolveSince(at, changedSince(at))
  changesByBase[at] = { changed: r.changed, global: r.global }
  if (state.lineMaps?.[at]) linesByBase[at] = linesSince(at, r.messageLines)
  for (const n of r.notes) log(`since ${at.slice(0, 12)}: ${n}`)
}
const sel = forcedFull()
  ? { all: true, reason: 'full run asked for (EE_GATE_FULL=1)', files: allE2e, why: {} }
  : selectE2e({ allE2e, state, changesByBase, testDeps: e2eTestDeps(allE2e), linesByBase })
const bases = [...new Set(Object.values(state.files).map((r) => r.at))].map((b) => b.slice(0, 12)).join(', ') || 'none'

const dry = process.argv.includes('--dry-run')
if (sel.files.length === 0) {
  log(`nothing to run: no e2e file ran any code changed since it last passed (on ${bases})`)
  if (!dry) noteSelection({ suite: 'e2e', base: null, selected: 0, total: allE2e.length, reason: `bases ${bases}` })
  process.exit(0)
}
if (sel.all && sel.reason) log(`all ${allE2e.length} files: ${sel.reason}`)
else {
  log(`${sel.files.length} of ${allE2e.length} files (each against the commit it last passed on: ${bases}):`)
  for (const f of sel.files) console.log(`  ${path.basename(f)} — ${sel.why[f]}`)
}
const counts = Object.entries(
  Object.values(sel.why).reduce((acc, w) => ({ ...acc, [w]: (acc[w] ?? 0) + 1 }), /** @type {Record<string, number>} */ ({})),
).sort((a, b) => b[1] - a[1])
if (!dry) noteSelection({
  suite: 'e2e',
  base: null,
  selected: sel.all ? 'all' : sel.files.length,
  total: allE2e.length,
  reason: sel.reason || counts.slice(0, 3).map(([w, n]) => `${n}× ${w}`).join('; '),
})

if (process.argv.includes('--dry-run')) process.exit(0)

// One harness stack per worker: never start more stacks than there are files to run.
const workers = process.env.E2E_WORKERS ?? String(Math.min(2, sel.files.length))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ee-e2e-deps-'))
const startedAt = Date.now()
const run = spawnSync(path.join(root, 'scripts', 'e2e.sh'), ['--pass-with-no-tests', ...(sel.all ? [] : sel.files)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, E2E_WORKERS: workers, EE_E2E_DEPS: '1', EE_E2E_DEPS_OUT: out },
})
record()
fs.rmSync(out, { recursive: true, force: true })
process.exit(run.status ?? 1)

/** Files that passed vouch for HEAD only when HEAD did not move and nothing was uncommitted. */
function record() {
  if (head() !== startHead) return log('HEAD moved during the run; not recording it')
  if (!treeClean()) return log('uncommitted changes; this run is not recorded')
  if (!fs.existsSync(playwrightReport) || fs.statSync(playwrightReport).mtimeMs < startedAt) {
    return log(`no Playwright report from this run (${playwrightReport}); not recording it`)
  }
  const selected = new Set(sel.files)
  const passed = passedE2eFiles(JSON.parse(fs.readFileSync(playwrightReport, 'utf8'))).filter((f) => selected.has(f))
  if (run.status === 0 && passed.length !== sel.files.length) {
    // A green run in which a selected file has no passing tests here (all of them filtered out
    // by grepInvert, e.g. the @release smoke): it touched nothing, so record it as passed empty.
    for (const f of sel.files) if (!passed.includes(f)) passed.push(f)
  }
  if (passed.length === 0) return log('no file passed; nothing to record')
  const read = (name) => {
    const p = path.join(out, name)
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null
  }
  const startup = read('startup.json')
  const graph = read('graph.json')
  if (!startup || !graph) return log('the run left no startup/graph record; not recording it')
  /** @type {Record<string, Set<string>>} */
  const deps = Object.fromEntries(passed.map((f) => [f, new Set()]))
  /** @type {Record<string, Record<string, [number, number][]>>} executed lines per e2e file, over its tests */
  const lines = Object.fromEntries(passed.map((f) => [f, {}]))
  for (const { file, files, lines: ran } of readJsonl(out, 'raw')) {
    if (!deps[file]) continue
    for (const f of files) deps[file].add(f)
    for (const [f, r] of Object.entries(ran ?? {})) lines[file][f] = mergeRanges([...(lines[file][f] ?? []), ...r])
  }
  writeState(
    'e2e',
    mergeE2eRun(state, {
      at: startHead,
      passed: Object.fromEntries(Object.entries(deps).map(([k, v]) => [k, [...v]])),
      lines,
      lineMap: { fnLines: graph.fnLines ?? {}, importLines: graph.importLines ?? {}, startupLines: startup.lines ?? {} },
      startup: startup.inner,
      importers: graph.importers,
      inner: [...new Set([...graph.inner, ...startup.inner])],
      seen: graph.seen,
    }),
  )
  const failed = sel.files.length - passed.length
  log(`recorded ${passed.length} file(s) as green on ${startHead.slice(0, 12)}${failed ? `; ${failed} did not pass and keep their last green commit` : ''}`)
}
