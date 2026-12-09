#!/usr/bin/env node
// Test cache for Vitest (scripts/test-cache/README.md). Runs only the spec files a change can
// affect since this suite last passed on a clean tree:
//   node scripts/test-cache/vitest.mjs <unit|components> [-- <vitest run args …>]
// Every spec file keeps the commit it last passed on; the specs are grouped by that commit and
// each group meets the changes since it (one `vitest list --changed` per distinct commit).
// Affected = Vitest's own import graph over the resolved change list (derive.mjs: reworded
// messages → the files naming them, additive migrations dropped) plus, for unit, the specs that
// read, list or run the changed files (recorded by vitest-record.ts). Toolchain and other schema
// changes run the specs standing on that commit; a spec never recorded runs; EE_GATE_FULL=1 runs
// all. After a run (green or red) on a clean tree, every spec file that passed, and every spec no
// change reached, stands on HEAD.
// Second proof (content manifests, manifest.mjs): a selected spec file whose recorded passing
// manifest matches the content now is skipped too; every spec file that passed with a complete
// closure records one (dirty trees included: manifests are content, not commits).
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { globalTrigger, mergeVitestRun, passedVitestFiles, selectUnitExtras, selectVitest, toVitestState, vitestBases } from './core.mjs'
import { changedSince, resolveSince, forcedFull, head, isCommit, noteSelection, readJsonl, readState, root, treeClean, writeState } from './lib.mjs'
import { componentClosure, matchManifests, recordManifests, startContext, unitClosure } from './manifest.mjs'

const suite = process.argv[2]
const configs = { unit: 'vitest.config.ts', components: 'vitest.browser.config.ts' }
const config = configs[suite]
if (!config) {
  console.error('usage: scripts/test-cache/vitest.mjs <unit|components> [-- <vitest args>]')
  process.exit(2)
}
const dash = process.argv.indexOf('--')
const passthrough = dash === -1 ? [] : process.argv.slice(dash + 1)
const vitest = path.join(root, 'node_modules', '.bin', 'vitest')
const log = (m) => console.log(`test-cache › ${suite}: ${m}`)

if (suite === 'components') execFileSync('node', ['scripts/patch-vitest-browser-iframeid.mjs'], { cwd: root, stdio: 'inherit' })

const startHead = head()
// The content at run start: manifests are matched against it now and recorded from it after the run.
const content = startContext(suite)
const allSpecs = listSpecs([])
const state = toVitestState(readState(suite), allSpecs)
const { byBase: specsByBase } = vitestBases(state, allSpecs)
const bases = Object.keys(specsByBase)
const baseList = bases.map((b) => b.slice(0, 12)).join(', ') || 'none'
/** @type {{ files: string[] | null, reason: string, unreached?: string[] }} */
const plan = byContent(choose())

/**
 * Drops the selected spec files whose passing manifest matches the content now. Applies after a
 * global trigger too (it selected everything; unchanged content still proves those files green).
 * Matched files stand on HEAD in the commit record like unreached ones.
 * @param {{ files: string[] | null, reason: string, unreached?: string[] }} p
 */
function byContent(p) {
  if (forcedFull()) return p
  const candidates = p.files ?? allSpecs
  if (candidates.length === 0) return p
  const { matched, misses } = matchManifests(content, candidates)
  const still = Object.entries(misses).filter(([, n]) => n > 0).map(([w, n]) => `${n}× ${w}`).join('; ')
  log(`manifest match: ${matched.size} of ${candidates.length} selected spec file(s) skipped${still ? ` (still run: ${still})` : ''}`)
  if (matched.size === 0) return p
  return {
    files: candidates.filter((f) => !matched.has(f)),
    unreached: [...(p.unreached ?? []), ...matched.keys()],
    reason: `${p.reason}; ${matched.size} skipped by manifest match`,
  }
}

function choose() {
  if (forcedFull()) return { files: null, reason: 'full run asked for (EE_GATE_FULL=1)' }
  if (bases.length === 0) return { files: null, reason: 'no green run recorded yet' }
  /** @type {Record<string, { global: string | null, affected: string[] }>} */
  const byBase = {}
  for (const at of bases) {
    if (!isCommit(at)) continue
    const specs = specsByBase[at]
    const changed = changedSince(at)
    // Release bumps, reworded messages and additive migrations narrowed to the code they reach (derive.mjs).
    const resolved = resolveSince(at, changed)
    for (const n of resolved.notes) log(`since ${at.slice(0, 12)}: ${n}`)
    let global = resolved.global
    for (const c of resolved.changed) global ??= globalTrigger(suite, c)
    if (global) {
      byBase[at] = { global, affected: [] }
      continue
    }
    // The import graph sees the resolved list (see vcs-provider.mjs); specs that read files from
    // disk are matched against the raw one.
    const fromGraph = resolved.changed.length === 0 ? [] : listSpecs(['--changed', at, '--experimental.vcsProvider', path.join(root, 'scripts', 'test-cache', 'vcs-provider.mjs')], resolved.changed)
    const deps = suite === 'unit' ? Object.fromEntries(specs.map((f) => [f, state.deps[f]]).filter(([, d]) => d)) : {}
    const extras = suite === 'unit' ? [...selectUnitExtras({ changed, deps })] : []
    byBase[at] = { global: null, affected: [...fromGraph, ...extras] }
    log(`since ${at.slice(0, 12)} (${specs.length} spec file(s) stand on it): ${changed.length} changed file(s)`)
  }
  const sel = selectVitest({ allSpecs, state, byBase })
  if (sel.files.length === allSpecs.length) {
    const reasons = [...new Set(Object.values(sel.why))]
    return { files: null, reason: reasons.length === 1 ? reasons[0] : `every spec file can see a change (bases ${baseList})` }
  }
  const counts = Object.entries(Object.values(sel.why).reduce((acc, w) => ({ ...acc, [w]: (acc[w] ?? 0) + 1 }), /** @type {Record<string, number>} */ ({}))).sort((a, b) => b[1] - a[1])
  // Specs no change reached are as green on HEAD as on their commit.
  const unreached = allSpecs.filter((f) => !sel.why[f])
  return { files: sel.files, unreached, reason: counts.length ? counts.slice(0, 3).map(([w, n]) => `${n}× ${w}`).join('; ') : `changes since ${baseList}` }
}

/**
 * Spec files of the suite (`vitest list --filesOnly`); with `--changed`, those whose import
 * graph reaches `changedFiles`.
 * @param {string[]} args
 * @param {string[]} [changedFiles]
 */
function listSpecs(args, changedFiles = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ee-test-cache-'))
  const listed = path.join(tmp, 'list.json')
  const changedJson = path.join(tmp, 'changed.json')
  fs.writeFileSync(changedJson, JSON.stringify(changedFiles))
  const r = spawnSync(vitest, ['list', '--config', config, ...args, '--filesOnly', `--json=${listed}`], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, EE_TEST_CACHE_CHANGED: changedJson },
  })
  if (r.status !== 0) {
    console.error(`test-cache › ${suite}: vitest list failed (exit ${r.status}); refusing to guess which specs to skip`)
    process.exit(r.status ?? 1)
  }
  const out = [...new Set(JSON.parse(fs.readFileSync(listed, 'utf8')).map((e) => path.relative(root, e.file)))].sort()
  fs.rmSync(tmp, { recursive: true, force: true })
  return out
}

if (plan.files && plan.files.length === 0) {
  log(`nothing to run: ${plan.reason} (last green on ${baseList})`)
  noteSelection({ suite, base: null, selected: 0, total: allSpecs.length, reason: `bases ${baseList}` })
  if (head() === startHead && treeClean()) writeState(suite, { ...mergeVitestRun(state, { at: startHead, passed: plan.unreached ?? [], deps: {}, allSpecs }), at: new Date().toISOString() })
  process.exit(0)
}
log(plan.files ? `${plan.files.length} of ${allSpecs.length} spec file(s): ${plan.reason}` : `all ${allSpecs.length} spec files: ${plan.reason}`)
noteSelection({ suite, base: null, selected: plan.files ? plan.files.length : 'all', total: allSpecs.length, reason: plan.reason })

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ee-test-run-'))
const depsDir = suite === 'unit' ? path.join(tmp, 'deps') : null
if (depsDir) fs.mkdirSync(depsDir)
const results = path.join(tmp, 'results.json')
// Our reporter rides next to the ones asked for; with none asked for, Vitest's default stays.
const reporters = [...(passthrough.some((a) => a.startsWith('--reporter')) ? [] : ['--reporter=default']), `--reporter=${path.join(root, 'scripts', 'test-cache', 'vitest-results.mjs')}`]
const run = spawnSync(vitest, ['run', '--config', config, ...passthrough, ...reporters, ...(plan.files ?? [])], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, EE_TEST_CACHE_RESULTS: results, ...(depsDir ? { EE_TEST_DEPS_DIR: depsDir } : {}) },
})
record()
fs.rmSync(tmp, { recursive: true, force: true })
process.exit(run.status ?? 1)

/**
 * Content manifests for every passing spec file (any tree), then the commit record: spec files that
 * passed vouch for HEAD only when HEAD did not move and nothing was uncommitted.
 */
function record() {
  if (!fs.existsSync(results)) return log('the run left no per-file results; not recording it')
  const out = JSON.parse(fs.readFileSync(results, 'utf8'))
  const ran = new Set(plan.files ?? allSpecs)
  const passed = passedVitestFiles(out).filter((f) => ran.has(f))
  /** @type {Record<string, any>} */
  const unitDeps = {}
  if (depsDir) for (const { spec, ...d } of readJsonl(depsDir, 'unit-')) unitDeps[spec] = d
  recordContent(passed, unitDeps, out.closures ?? {})
  if (head() !== startHead) return log('HEAD moved during the run; not recording it')
  if (!treeClean()) return log('uncommitted changes; this run is not recorded (each spec file keeps its last clean green commit)')
  /** @type {Record<string, unknown>} */
  const deps = {}
  // The closure went into the manifests (recordContent), not the commit record.
  for (const [spec, { modules: _m, packages: _p, ...d }] of Object.entries(unitDeps)) deps[spec] = d
  writeState(suite, { ...mergeVitestRun(state, { at: startHead, passed: [...passed, ...(plan.unreached ?? [])], deps, allSpecs }), at: new Date().toISOString() })
  const failed = ran.size - passed.length
  log(`recorded ${passed.length} spec file(s) as green on ${startHead.slice(0, 12)}${failed ? `; ${failed} did not pass and keep their last green commit` : ''}`)
}

/**
 * Records a manifest for each passing spec file whose closure is complete: unit from the worker
 * (vitest-record.ts → deps jsonl), components from the browser module graph (vitest-results.mjs).
 * @param {string[]} passed
 * @param {Record<string, any>} unitDeps
 * @param {Record<string, string[] | null>} browserClosures
 */
function recordContent(passed, unitDeps, browserClosures) {
  const closures = passed
    .map((spec) => (suite === 'unit' ? (unitDeps[spec] ? unitClosure(spec, unitDeps[spec]) : null) : componentClosure(spec, browserClosures[spec])))
    .filter((c) => c !== null)
  const { recorded, changed } = recordManifests(content, closures)
  const without = passed.length - closures.length
  log(`content manifests: ${recorded} recorded${without ? `; ${without} passing spec file(s) without a complete closure` : ''}${changed.length ? `; ${changed.length} whose inputs changed during the run` : ''}`)
}
