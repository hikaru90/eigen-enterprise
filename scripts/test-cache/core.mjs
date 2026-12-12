// Test cache, pure part (scripts/test-cache/README.md): which tests a change can affect.
// Everything here is data in, data out; git and the file system live in lib.mjs.
import path from 'node:path'
import { classifyHunks, mergeRanges, rangesIntersect } from './lines.mjs'

/** Changes that can affect any test: the toolchain, the schema, the messages, the cache itself. */
const EVERYWHERE = [
  /^package(-lock)?\.json$/,
  /^vite\.config\.[cm]?[jt]s$/,
  /^svelte\.config\.[cm]?js$/,
  /^tsconfig(\..+)?\.json$/,
  /^\.npmrc$/,
  /^drizzle\//,
  /^messages\//,
  /^project\.inlang\/settings\.json$/,
  /^vendor\//,
  /^scripts\/test-cache\//,
  // derive.mjs reads migrations with its tokenizer: a change there changes what counts as additive.
  /^scripts\/check-migrations\.mjs$/,
]

/** Vitest suites only: their runner's config and setup (Playwright never loads them). */
const VITEST_EVERYWHERE = [
  /^vitest(\.browser)?\.config\.[cm]?[jt]s$/,
  /^vitest\.global-(setup|teardown)\.ts$/,
  /^scripts\/patch-vitest-browser-iframeid\.mjs$/,
]

/** Browser e2e only: the harness, mock services and files the server sends as they are. */
export const E2E_EVERYWHERE = [
  /^playwright\.config\.[cm]?[jt]s$/,
  // The harness every file runs (global setup, the fixture-wrapped `test`) and data fixtures the
  // tests read from disk. Helper modules are not here: a file runs when it imports one (testDeps).
  /^src\/routes\/e2e\/(global-setup|e2e-test)\.ts$/,
  /^src\/routes\/e2e\/(?!.*\.([cm]?[jt]s)$)/,
  /^scripts\/mock-/,
  /^scripts\/(e2e|tag-gate|release)\.sh$/,
  // The hello module the e2e harness builds into modules-dist (boot.ts lists it at start): its
  // build script and fixture are not code any recorded run executes from the repo.
  /^scripts\/e2e-hello-module\.sh$/,
  /^contracts\/fixtures\/official-modules\//,
  /^scripts\/(migrate|ensure-[^/]+|apply-rls|db-urls|load-env|env-file|e2e-databases)\.mjs$/,
  /^static\//,
  /^src\/app\.(html|d\.ts)$/,
  /^src\/service-worker/,
  // Every request passes the hooks; env files decide what the server boots with; the gate
  // scripts decide what runs and what counts as green.
  /^src\/hooks(\.(server|client))?\.[jt]s$/,
  /^\.env(\..+)?$/,
  /^scripts\/(push|ci-gate|ci-local|gate-step)\.sh$/,
  /^scripts\/gate-cache\.mjs$/,
]

/** Where code the e2e server runs lives. */
export const RUNTIME = /^(src|modules)\//
/** What the recorder can see: modules the dev server transforms. */
export const RECORDABLE = /\.([cm]?[jt]sx?|svelte)$/
/** Never loaded by the running app. */
export const NOT_RUNTIME = /\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)(README|CHANGELOG)\.md$|^src\/routes\/e2e\//

/** The root manifests a release commit (`[release] vX.Y.Z`) bumps. */
const VERSIONED = new Set(['package.json', 'package-lock.json'])

/**
 * True when `file` (the root package.json or package-lock.json) differs between `before` and
 * `after` only in the root version (and, in the lockfile, `packages[""].version`). Such a release
 * bump (`[release] vX.Y.Z`) changes no dependency, script or config. The version is a label: code
 * reads it as APP_VERSION and no test depends on its value (specs pin their own fixture versions),
 * so selection ignores a bump: not global, not through the import graph or the e2e record. Specs
 * that read package.json from disk still re-run (selectUnitExtras gets the full change list).
 * @param {string} file repo-relative
 * @param {string | null} before content at the base, null when absent
 * @param {string | null} after content now, null when absent
 */
export function isVersionBump(file, before, after) {
  if (!VERSIONED.has(file) || before == null || after == null) return false
  /** @param {string} text */
  const strip = (text) => {
    const json = JSON.parse(text)
    const version = json.version
    delete json.version
    if (json.packages?.['']) delete json.packages[''].version
    return { version, rest: JSON.stringify(json) }
  }
  try {
    const a = strip(before)
    const b = strip(after)
    return a.version !== b.version && a.rest === b.rest
  } catch {
    return false
  }
}

/**
 * Why `file` re-runs the whole suite, or null.
 * @param {'unit'|'components'|'e2e'} suite
 * @param {string} file repo-relative
 * @param {Set<string>} [versionBumps] files whose change is only a release bump (isVersionBump)
 */
export function globalTrigger(suite, file, versionBumps) {
  if (VERSIONED.has(file) && versionBumps?.has(file)) return null
  if (EVERYWHERE.some((re) => re.test(file))) return `${file} can affect every test`
  if (suite === 'e2e' && E2E_EVERYWHERE.some((re) => re.test(file))) return `${file} is part of the e2e harness`
  if (suite !== 'e2e' && VITEST_EVERYWHERE.some((re) => re.test(file))) return `${file} configures Vitest`
  return null
}

/** The pinned official modules (modules.lock.json); their bundles run from modules-dist/<id>/<version>/. */
export const MODULES_LOCK = 'modules.lock.json'

/**
 * Which pinned modules a modules.lock.json change gives a different bundle: a new version or
 * sha256, an added or a removed module. The bundle itself is downloaded, not in git, so this is
 * the only way a change to a module's code reaches selection. A side that is missing or does not
 * parse cannot be compared: a global trigger, never a guess.
 * @param {string | null} before the lock at the base
 * @param {string | null} after the lock now
 * @returns {{ modules: string[] } | { global: string }}
 */
export function changedPins(before, after) {
  /** @param {string | null} text @returns {Record<string, unknown> | null} */
  const parse = (text) => {
    if (text == null) return null
    try {
      const v = JSON.parse(text)
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null
    } catch {
      return null
    }
  }
  const a = parse(before)
  const b = parse(after)
  if (!a || !b) return { global: `${MODULES_LOCK} ${!a ? 'at the base' : 'now'} is missing or not a JSON object: cannot tell which module bundles changed` }
  const ids = new Set([...Object.keys(a), ...Object.keys(b)])
  /** @param {any} e */
  const key = (e) => (e && typeof e === 'object' ? `${e.version}\u0000${e.sha256}` : JSON.stringify(e))
  return { modules: [...ids].filter((id) => !(id in a) || !(id in b) || key(a[id]) !== key(b[id])).sort() }
}

/**
 * Unit specs whose result depends on files they read, list or run rather than import
 * (the import graph Vitest's `--changed` follows does not see those).
 * @param {{ changed: string[], deps: Record<string, { reads?: string[], dirs?: string[], recursiveDirs?: string[], spawnRepo?: boolean, spawnTmp?: boolean }> }} input
 * @returns {Set<string>}
 */
export function selectUnitExtras({ changed, deps }) {
  const out = new Set()
  for (const [spec, d] of Object.entries(deps)) {
    if (d.spawnRepo && changed.length > 0) {
      out.add(spec)
      continue
    }
    const reads = new Set(d.reads ?? [])
    const dirs = new Set(d.dirs ?? [])
    const rec = d.recursiveDirs ?? []
    for (const c of changed) {
      const dir = path.posix.dirname(c)
      if (
        reads.has(c) ||
        dirs.has(dir) ||
        rec.some((r) => c.startsWith(`${r}/`)) ||
        (d.spawnTmp && /^(scripts|ee|bin)\//.test(c))
      ) {
        out.add(spec)
        break
      }
    }
  }
  return out
}

/**
 * The changed files plus the code that can observe them without running their functions:
 * direct importers always (a changed constant is read there), and on through importers that
 * never ran code of their own in a recorded run (re-export barrels, constant modules).
 * @param {string[]} changed
 * @param {Record<string, string[]>} importers
 * @param {string[]} inner files with a non-module-level function that ran
 */
export function expandChanged(changed, importers, inner) {
  const ran = new Set(inner)
  const out = new Set(changed)
  const queue = [...changed]
  while (queue.length > 0) {
    const file = /** @type {string} */ (queue.shift())
    for (const imp of importers[file] ?? []) {
      if (out.has(imp)) continue
      out.add(imp)
      if (!ran.has(imp)) queue.push(imp)
    }
  }
  return out
}

/**
 * The import side of an e2e manifest's closure, the mirror of expandChanged: every file a closure
 * file imports, and onward only through files whose own code never ran (barrels, constants). The
 * e2e server is shared by every test, so a module body runs once, during whichever test loads it
 * first; a later test that only reads its module-level values (a constant, a schema, a registry)
 * never shows it in its coverage. Any change expandChanged carries into a closure file is then in
 * the closure too.
 * @param {Iterable<string>} files
 * @param {Record<string, string[]>} importers file → files that import it
 * @param {Iterable<string>} inner files whose own code ran
 */
export function importClosure(files, importers, inner) {
  const ran = new Set(inner)
  /** @type {Record<string, string[]>} */
  const imports = {}
  for (const [file, by] of Object.entries(importers)) for (const b of by) (imports[b] ??= []).push(file)
  const out = new Set(files)
  const queue = [...out]
  while (queue.length > 0) {
    const file = /** @type {string} */ (queue.shift())
    for (const dep of imports[file] ?? []) {
      if (out.has(dep)) continue
      out.add(dep)
      if (!ran.has(dep)) queue.push(dep)
    }
  }
  return out
}

/**
 * The e2e record: every e2e file with the commit it last passed on (`at`) and the repo files
 * its run there touched (`deps`); plus, for the whole suite, the code that ran while the dev
 * server started, the dev server's import graph and the files whose own code ran.
 * Records from the line recorder also carry, per e2e file, the original lines it executed per
 * repo file (`lines`), and per commit a file stands on, that commit's `lineMaps`: lines inside
 * functions, import lines and the lines that ran while the server started.
 * @typedef {[number, number][]} Ranges
 * @typedef {{ fnLines: Record<string, Ranges>, importLines: Record<string, Ranges>, startupLines: Record<string, Ranges> }} LineMap
 * @typedef {{ version: 2, files: Record<string, { at: string, deps: string[], lines?: Record<string, Ranges> }>, startup: string[], importers: Record<string, string[]>, inner: string[], lineMaps?: Record<string, LineMap> }} E2eState
 */

/** @returns {E2eState} */
export function emptyE2eState() {
  return { version: 2, files: {}, startup: [], importers: {}, inner: [], lineMaps: {} }
}

/**
 * Reads a stored record; the single-base one from before per-file bases gives every recorded
 * file that base.
 * @param {any} stored
 * @returns {E2eState}
 */
export function toE2eState(stored) {
  if (!stored) return emptyE2eState()
  if (stored.version === 2) return { ...emptyE2eState(), ...stored, lineMaps: stored.lineMaps ?? {} }
  if (!stored.base || !stored.map) return emptyE2eState()
  const m = stored.map
  return {
    version: 2,
    files: Object.fromEntries(Object.entries(m.tests ?? {}).map(([f, deps]) => [f, { at: stored.base, deps }])),
    startup: m.startup ?? [],
    importers: m.importers ?? {},
    inner: m.inner ?? [],
    lineMaps: {},
  }
}

/**
 * Which e2e files to run. Each file is compared with the commit it last passed on, so a failed
 * run only re-runs what failed plus what changed since the others passed.
 * `changesByBase[at]`: the changes since `at` as lib.mjs resolveChanges gives them (`global`
 * when one of them can affect every test); a base missing there (the commit is gone) runs.
 * `testDeps[file]`: the repo files the test process itself imports for that e2e file (helpers,
 * $lib fixtures; lib.mjs e2eTestDeps), which the dev server's record cannot see.
 * `linesByBase[at]`: the zero-context diff hunks since `at` and the import lines of the files as
 * they are now. With them and the base's line map, a changed file whose hunks all lie in
 * functions runs only the tests that executed a changed line; import-only hunks run nothing; a
 * module-level hunk, a file without a line map, or a test recorded without lines falls back to
 * the file (and its importers, expandChanged).
 * `changesByBase[at].modules`: pinned modules whose bundle changed (changedPins). A file runs when
 * its record executed that module's bundle (modules-dist/<id>/, any version); a changed module no
 * recorded run executed runs every file.
 * @param {{ allE2e: string[], state: E2eState, changesByBase: Record<string, { changed: string[], global: string | null, modules?: string[] }>, testDeps?: Record<string, string[]>, linesByBase?: Record<string, { hunks: Record<string, { oldStart: number, oldCount: number, newStart: number, newCount: number }[]>, newImportLines: Record<string, Ranges> }> }} input
 * @returns {{ all: boolean, reason: string, files: string[], why: Record<string, string> }}
 */
export function selectE2e({ allE2e, state, changesByBase, testDeps = {}, linesByBase = {} }) {
  // Code that ran while the server started and in no test: no record can say which tests rely
  // on it, so a change there runs every file. Startup code that also runs inside tests is
  // selected by the tests that run it, like any other code.
  const records = Object.values(state.files)
  const inTests = new Set(records.flatMap((r) => r.deps))
  const startup = new Set(state.startup.filter((f) => !inTests.has(f)))
  /** @type {Map<string, { global: string | null, changed: Set<string>, touched: Set<string>, fnHunks: Map<string, Ranges>, modules: string[] } | null>} */
  const perBase = new Map()
  const resolve = (at) => {
    if (perBase.has(at)) return perBase.get(at)
    const c = changesByBase[at]
    let entry = null
    if (c) {
      let global = c.global
      for (const f of c.changed) global ??= globalTrigger('e2e', f)
      // A runtime file coverage cannot see (read from disk, sent as is) that no recorded run
      // touched: nothing says which tests rely on it, so every file runs.
      if (!global) {
        const known = new Set([...inTests, ...Object.keys(state.importers), ...Object.values(state.importers).flat(), ...state.startup])
        const blind = c.changed.find((f) => RUNTIME.test(f) && !RECORDABLE.test(f) && !NOT_RUNTIME.test(f) && !known.has(f))
        if (blind) global = `${blind} has no coverage record (not code the recorder sees)`
      }
      /** files judged by their changed lines (all hunks in functions), → those lines */
      const fnHunks = new Map()
      const fileLevel = []
      const map = state.lineMaps?.[at]
      const diff = linesByBase[at]
      for (const f of c.changed) {
        const hunks = diff?.hunks[f]
        const fnLines = map?.fnLines[f]
        if (!global && hunks && hunks.length > 0 && fnLines) {
          const k = classifyHunks({ hunks, fnLines, importLines: map.importLines[f] ?? [], newImportLines: diff.newImportLines[f] })
          if (k.moduleLevel.length === 0) {
            if (k.fn.length > 0) fnHunks.set(f, k.fn)
            continue
          }
        }
        fileLevel.push(f)
      }
      const touched = global ? new Set() : expandChanged(fileLevel, state.importers, state.inner)
      if (!global) for (const t of touched) if (startup.has(t)) {
        global = `${t} runs only when the server starts`
        break
      }
      // A changed function line that ran while the server started and in no test's record.
      if (!global) for (const [f, fn] of fnHunks) {
        const boot = map?.startupLines[f]
        const hit = boot ? rangesIntersect(mergeRanges(boot), fn) : null
        if (hit === null) continue
        const inATest = records.some((r) => r.lines?.[f] && rangesIntersect(mergeRanges(r.lines[f]), fn) !== null)
        if (!inATest) {
          global = `${f}:${hit} runs only when the server starts`
          break
        }
      }
      const modules = c.modules ?? []
      if (!global) {
        const unseen = modules.find((id) => !records.some((r) => r.deps.some((d) => d.startsWith(`modules-dist/${id}/`))))
        if (unseen) global = `${MODULES_LOCK} pins a new ${unseen} and no recorded e2e run executed it`
      }
      entry = { global, changed: new Set(c.changed), touched, fnHunks, modules }
    }
    perBase.set(at, entry)
    return entry
  }
  /** @type {Record<string, string>} */
  const why = {}
  for (const file of allE2e) {
    const rec = state.files[file]
    if (!rec) {
      why[file] = 'no recorded run of this file'
      continue
    }
    const base = resolve(rec.at)
    if (!base) why[file] = `its last green commit ${rec.at.slice(0, 12)} is gone`
    else if (base.global) why[file] = base.global
    else if (base.changed.has(file)) why[file] = 'the test file changed'
    else if ((testDeps[file] ?? []).some((f) => base.changed.has(f))) why[file] = `it imports ${(testDeps[file] ?? []).find((f) => base.changed.has(f))}`
    else {
      const hit = rec.deps.find((f) => base.touched.has(f))
      const ranModule = base.modules.find((id) => rec.deps.some((d) => d.startsWith(`modules-dist/${id}/`)))
      if (hit) why[file] = `it ran ${hit}`
      else if (ranModule) why[file] = `it ran module ${ranModule} (${MODULES_LOCK} pins a new release)`
      else
        for (const [f, fn] of base.fnHunks) {
          if (!rec.lines) {
            // Recorded before lines: the file decides.
            if (rec.deps.includes(f)) why[file] = `it ran ${f}`
          } else if (rec.lines[f]) {
            const line = rangesIntersect(mergeRanges(rec.lines[f]), fn)
            if (line !== null) why[file] = `it ran ${f}:${line}`
          }
          if (why[file]) break
        }
    }
  }
  const files = allE2e.filter((f) => why[f])
  const all = files.length === allE2e.length && allE2e.length > 0
  const reasons = [...new Set(Object.values(why))]
  return { all, reason: all && reasons.length === 1 ? reasons[0] : '', files, why }
}

/**
 * The e2e files of a Playwright JSON report in which every test passed or was skipped, plus the
 * `selected` files the report does not list at all (every test in them filtered out, like the
 * @release smoke: nothing ran, nothing can fail). A run-level error (global setup, a crashed
 * worker, an aborted run) vouches for none.
 * Unlisted files count only when the run exited 0 (`runOk`) and the report is not interrupted:
 * a run stopped early (max failures, a signal) never reached them, which is not a pass.
 * @param {{ errors?: unknown[], suites?: any[], status?: string }} report
 * @param {string[]} [selected]
 * @param {{ runOk?: boolean }} [opts]
 * @returns {string[]}
 */
export function passedE2eFiles(report, selected = [], { runOk = false } = {}) {
  if ((report.errors ?? []).length > 0) return []
  const complete = runOk && report.status !== 'interrupted'
  /** @param {any} suite @returns {string[]} */
  const statuses = (suite) => [
    ...(suite.specs ?? []).flatMap((s) => (s.tests ?? []).map((t) => t.status)),
    ...(suite.suites ?? []).flatMap(statuses),
  ]
  const listed = new Set((report.suites ?? []).map((s) => s.file))
  const passed = (report.suites ?? [])
    .filter((s) => {
      const st = statuses(s)
      return st.length > 0 && st.every((x) => x === 'expected' || x === 'skipped')
    })
    .map((s) => s.file)
  return [...passed, ...(complete ? selected.filter((f) => !listed.has(f)) : [])].sort()
}

/**
 * The record after a run: files that passed get `at` and this run's deps, the rest keep theirs.
 * @param {E2eState} old
 * `lines` (per passed file) and `lineMap` (this commit's) come from the line recorder; line maps
 * are kept for exactly the commits some file still stands on.
 * @param {{ at: string, passed: Record<string, string[]>, lines?: Record<string, Record<string, Ranges>>, lineMap?: LineMap, startup: string[], importers: Record<string, string[]>, inner: string[], seen: string[] }} run
 * @returns {E2eState}
 */
export function mergeE2eRun(old, run) {
  const importers = { ...old.importers }
  for (const [file, imps] of Object.entries(run.importers)) {
    importers[file] = [...new Set([...(importers[file] ?? []), ...imps])].sort()
  }
  const seen = new Set(run.seen)
  const inner = new Set(old.inner.filter((f) => !seen.has(f)))
  for (const f of run.inner) inner.add(f)
  const files = { ...old.files }
  for (const [f, deps] of Object.entries(run.passed)) {
    const lines = run.lines?.[f]
    files[f] = { at: run.at, deps: [...deps].sort(), ...(lines ? { lines } : {}) }
  }
  const maps = { ...(old.lineMaps ?? {}), ...(run.lineMap ? { [run.at]: run.lineMap } : {}) }
  const standing = new Set(Object.values(files).map((r) => r.at))
  const lineMaps = Object.fromEntries(Object.entries(maps).filter(([at]) => standing.has(at)))
  return { version: 2, files, startup: [...run.startup], importers, inner: [...inner].sort(), lineMaps }
}

/**
 * @template T
 * @param {Record<string, T>} old
 * @param {Record<string, T>} ran
 */
export function mergeUnitDeps(old, ran) {
  return { ...old, ...ran }
}

/**
 * The Vitest record (unit, components): every spec file with the commit it last passed on, plus
 * (unit) what each spec reads, lists or runs (selectUnitExtras).
 * @typedef {{ version: 2, files: Record<string, string>, deps: Record<string, any> }} VitestState
 */

/**
 * Reads a stored record; the single-base one (`{ base, deps }`) gives every spec file that base.
 * @param {any} stored
 * @param {string[]} allSpecs every spec file of the suite now
 * @returns {VitestState}
 */
export function toVitestState(stored, allSpecs) {
  if (!stored) return { version: 2, files: {}, deps: {} }
  if (stored.version === 2) return { version: 2, files: stored.files ?? {}, deps: stored.deps ?? {} }
  if (!stored.base) return { version: 2, files: {}, deps: stored.deps ?? {} }
  return { version: 2, files: Object.fromEntries(allSpecs.map((f) => [f, stored.base])), deps: stored.deps ?? {} }
}

/**
 * The spec files grouped by the commit they last passed on, and those with none.
 * @param {VitestState} state
 * @param {string[]} allSpecs
 */
export function vitestBases(state, allSpecs) {
  /** @type {Record<string, string[]>} */
  const byBase = {}
  const unrecorded = []
  for (const f of allSpecs) {
    const at = state.files[f]
    if (at) (byBase[at] ??= []).push(f)
    else unrecorded.push(f)
  }
  return { byBase, unrecorded }
}

/**
 * Which spec files to run. `byBase[at]`: why every spec at `at` runs (`global`), else the specs
 * the changes since `at` reach (import graph + unit extras; only those standing on `at` count).
 * A base missing there (the commit is gone) runs its specs; a spec never recorded runs.
 * @param {{ allSpecs: string[], state: VitestState, byBase: Record<string, { global: string | null, affected: string[] }> }} input
 * @returns {{ files: string[], why: Record<string, string> }}
 */
export function selectVitest({ allSpecs, state, byBase }) {
  /** @type {Record<string, string>} */
  const why = {}
  const affected = new Map(Object.entries(byBase).map(([at, b]) => [at, new Set(b.affected)]))
  for (const f of allSpecs) {
    const at = state.files[f]
    if (!at) why[f] = 'no green run recorded for this spec file'
    else if (!byBase[at]) why[f] = `its last green commit ${at.slice(0, 12)} is gone`
    else if (byBase[at].global) why[f] = /** @type {string} */ (byBase[at].global)
    else if (affected.get(at)?.has(f)) why[f] = `it can see a change since ${at.slice(0, 12)}`
  }
  return { files: allSpecs.filter((f) => why[f]).sort(), why }
}

/**
 * Spec files whose every test passed or was skipped, from the reporter's results
 * (vitest-results.mjs). A run-level error (unhandled error, failed setup) vouches for none.
 * @param {{ modules: { file: string, state: string }[], errors: number }} results
 */
export function passedVitestFiles({ modules, errors }) {
  if (errors > 0) return []
  return modules.filter((m) => m.state === 'passed' || m.state === 'skipped').map((m) => m.file).sort()
}

/**
 * The record after a run: passed specs get `at`, the rest keep theirs; deps of the specs that
 * ran replace their old ones. With `allSpecs`, spec files that no longer exist are dropped.
 * @param {VitestState} old
 * @param {{ at: string, passed: string[], deps: Record<string, any>, allSpecs?: string[] }} run
 * @returns {VitestState}
 */
export function mergeVitestRun(old, { at, passed, deps, allSpecs }) {
  const files = { ...old.files }
  for (const f of passed) files[f] = at
  let merged = mergeUnitDeps(old.deps, deps)
  if (allSpecs) {
    const keep = new Set(allSpecs)
    for (const f of Object.keys(files)) if (!keep.has(f)) delete files[f]
    merged = Object.fromEntries(Object.entries(merged).filter(([f]) => keep.has(f)))
  }
  return { version: 2, files, deps: merged }
}
