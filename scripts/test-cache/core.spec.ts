import { describe, expect, it } from 'vitest'
import {
  emptyE2eState,
  expandChanged,
  changedPins,
  globalTrigger,
  importClosure,
  isVersionBump,
  mergeE2eRun,
  mergeUnitDeps,
  mergeVitestRun,
  passedVitestFiles,
  selectVitest,
  toVitestState,
  vitestBases,
  passedE2eFiles,
  selectE2e,
  selectUnitExtras,
  toE2eState,
} from './core.mjs'

describe('globalTrigger', () => {
  it('re-runs everything when the toolchain, schema or messages change', () => {
    for (const p of ['package.json', 'package-lock.json', 'vite.config.ts', 'drizzle/0200_x.sql', 'drizzle/meta/_journal.json', 'messages/en.json', 'scripts/test-cache/core.mjs', 'scripts/check-migrations.mjs', 'svelte.config.js', 'tsconfig.json']) {
      expect(globalTrigger('unit', p), p).toBeTruthy()
      expect(globalTrigger('e2e', p), p).toBeTruthy()
    }
  })
  it('each runner config re-runs only the suites it runs', () => {
    for (const p of ['vitest.config.ts', 'vitest.browser.config.ts', 'vitest.global-setup.ts']) {
      expect(globalTrigger('unit', p), p).toBeTruthy()
      expect(globalTrigger('components', p), p).toBeTruthy()
      expect(globalTrigger('e2e', p), p).toBeNull()
    }
    expect(globalTrigger('e2e', 'playwright.config.ts')).toBeTruthy()
    expect(globalTrigger('unit', 'playwright.config.ts')).toBeNull()
  })
  it('e2e also re-runs everything for its harness, mocks and static files', () => {
    for (const p of ['src/routes/e2e/global-setup.ts', 'src/routes/e2e/e2e-test.ts', 'src/routes/e2e/fixtures/a.pdf', 'scripts/mock-gateway.mjs', 'scripts/e2e.sh', 'static/manifest.json', 'src/app.html']) {
      expect(globalTrigger('e2e', p), p).toBeTruthy()
      expect(globalTrigger('unit', p), p).toBeFalsy()
    }
  })
  it('a release bump (only the root version in package.json / package-lock.json) is not global', () => {
    const bumps = new Set(['package.json', 'package-lock.json'])
    for (const p of ['package.json', 'package-lock.json']) {
      expect(globalTrigger('unit', p, bumps), p).toBeNull()
      expect(globalTrigger('components', p, bumps), p).toBeNull()
      expect(globalTrigger('e2e', p, bumps), p).toBeNull()
    }
    // A bump never excuses another file.
    expect(globalTrigger('unit', 'drizzle/0200_x.sql', new Set(['drizzle/0200_x.sql']))).toBeTruthy()
  })
  it('e2e re-runs everything for server/client hooks, env files and the gate scripts', () => {
    for (const p of ['src/hooks.server.ts', 'src/hooks.client.ts', 'src/hooks.ts', '.env.example', '.env', 'scripts/push.sh', 'scripts/ci-gate.sh', 'scripts/ci-local.sh', 'scripts/gate-step.sh', 'scripts/gate-cache.mjs', 'scripts/tag-gate.sh', 'scripts/release.sh']) {
      expect(globalTrigger('e2e', p), p).toBeTruthy()
    }
  })
  it('ordinary source, e2e spec files and e2e helpers are not global (helpers count through the test-side imports)', () => {
    for (const p of ['modules/email/inbox/service.ts', 'src/routes/e2e/drive.e2e.ts', 'src/routes/e2e/test-helpers.ts', 'plan/progress.md']) {
      expect(globalTrigger('e2e', p), p).toBeFalsy()
      expect(globalTrigger('unit', p), p).toBeFalsy()
    }
  })
})

describe('selectUnitExtras (what the import graph cannot see)', () => {
  const deps = {
    'scripts/check-migrations.spec.ts': { reads: ['drizzle/meta/_journal.json'], dirs: [], spawnRepo: false, spawnTmp: false },
    'src/lib/kernel/ui-parity.spec.ts': { reads: ['src/routes/(nucleus)/m/email/+page.server.ts'], dirs: ['src/routes/(nucleus)/m/email'], recursiveDirs: ['src/routes'], spawnRepo: false, spawnTmp: false },
    'scripts/tag-gate.spec.ts': { reads: [], dirs: [], spawnRepo: false, spawnTmp: true },
    'scripts/assert-oss-no-secrets.spec.ts': { reads: [], dirs: [], spawnRepo: true, spawnTmp: false },
    'modules/a/a.spec.ts': { reads: [], dirs: [], spawnRepo: false, spawnTmp: false },
  }
  it('picks specs that read a changed file, list its directory, or run repo scripts', () => {
    expect([...selectUnitExtras({ changed: ['src/routes/(nucleus)/m/email/+page.server.ts'], deps })].sort()).toEqual([
      'scripts/assert-oss-no-secrets.spec.ts',
      'src/lib/kernel/ui-parity.spec.ts',
    ])
    // a new file in a directory a spec walks (recursively)
    expect(selectUnitExtras({ changed: ['src/routes/new/+page.svelte'], deps }).has('src/lib/kernel/ui-parity.spec.ts')).toBe(true)
    // a shell script a spec runs in a temp repo
    expect(selectUnitExtras({ changed: ['scripts/tag-gate.sh'], deps }).has('scripts/tag-gate.spec.ts')).toBe(true)
  })
  it('a spec that shells out inside the repo runs on any change', () => {
    expect([...selectUnitExtras({ changed: ['plan/progress.md'], deps })]).toEqual(['scripts/assert-oss-no-secrets.spec.ts'])
  })
})

describe('expandChanged', () => {
  const importers = {
    'modules/email/messages.ts': ['modules/email/index.ts'],
    'modules/email/index.ts': ['modules/email/service.ts', 'src/routes/x/+page.server.ts'],
    'modules/email/service.ts': ['modules/email/tools.ts'],
    'modules/email/tools.ts': ['src/lib/kernel/boot.ts'],
  }
  it('adds direct importers, and walks on only through files whose code never ran (barrels, constants)', () => {
    const inner = ['modules/email/service.ts', 'src/routes/x/+page.server.ts', 'modules/email/tools.ts']
    expect([...expandChanged(['modules/email/messages.ts'], importers, inner)].sort()).toEqual([
      'modules/email/index.ts',
      'modules/email/messages.ts',
      'modules/email/service.ts',
      'src/routes/x/+page.server.ts',
    ])
  })
})

describe('importClosure (the manifest side of expandChanged)', () => {
  const importers = {
    'modules/email/messages.ts': ['modules/email/index.ts'],
    'modules/email/index.ts': ['modules/email/service.ts', 'src/routes/x/+page.server.ts'],
    'modules/email/service.ts': ['modules/email/tools.ts'],
    'modules/email/tools.ts': ['src/lib/kernel/boot.ts'],
  }
  const inner = ['modules/email/service.ts', 'src/routes/x/+page.server.ts', 'modules/email/tools.ts']
  it('adds what a closure file imports, and walks on only through files whose code never ran', () => {
    // service.ts ran; it imports the barrel index.ts (never ran), which imports messages.ts.
    expect([...importClosure(['modules/email/service.ts'], importers, inner)].sort()).toEqual([
      'modules/email/index.ts',
      'modules/email/messages.ts',
      'modules/email/service.ts',
    ])
    // tools.ts imports service.ts, which ran its own code: its imports are its own closure's business.
    expect([...importClosure(['modules/email/tools.ts'], importers, inner)].sort()).toEqual(['modules/email/service.ts', 'modules/email/tools.ts'])
  })
  it('every change expandChanged carries into a closure file is in the closure', () => {
    const closure = importClosure(['src/routes/x/+page.server.ts'], importers, inner)
    for (const changed of Object.keys(importers)) {
      const reaches = [...expandChanged([changed], importers, inner)].some((f) => f === 'src/routes/x/+page.server.ts')
      if (reaches) expect(closure.has(changed), changed).toBe(true)
    }
  })
})

describe('selectE2e (each file against the commit it last passed on)', () => {
  const A = 'src/routes/e2e/a.e2e.ts'
  const B = 'src/routes/e2e/b.e2e.ts'
  const C = 'src/routes/e2e/c.e2e.ts'
  const allE2e = [A, B, C]
  const state = {
    ...emptyE2eState(),
    files: {
      [A]: { at: 'c1', deps: ['modules/email/service.ts', 'src/lib/kernel/registry.ts'] },
      [B]: { at: 'c1', deps: ['modules/drive/service.ts', 'src/lib/kernel/registry.ts'] },
    },
    startup: ['src/lib/kernel/boot.ts'],
    importers: { 'modules/email/consts.ts': ['modules/email/service.ts'] },
    inner: ['modules/email/service.ts', 'modules/drive/service.ts', 'src/lib/kernel/registry.ts', 'src/lib/kernel/boot.ts'],
  }
  const since = (changed: string[], global: string | null = null) => ({ c1: { changed, global } })
  it('runs only the files whose recorded code changed, plus files never recorded', () => {
    const r = selectE2e({ allE2e, state, changesByBase: since(['modules/email/service.ts']) })
    expect(r.all).toBe(false)
    expect(r.files).toEqual([A, C])
    expect(r.why[C]).toBe('no recorded run of this file')
  })
  it('a constant read by recorded code counts through its importer', () => {
    expect(selectE2e({ allE2e, state, changesByBase: since(['modules/email/consts.ts']) }).files).toContain(A)
  })
  it('runs nothing recorded when no recorded code changed', () => {
    expect(selectE2e({ allE2e, state, changesByBase: since(['plan/progress.md', 'src/cli/main.ts']) }).files).toEqual([C])
  })
  it('a changed runtime file coverage cannot record (no JS: sql, json read from disk, templates) with no record runs everything', () => {
    for (const f of ['modules/email/templates/welcome.html', 'modules/drive/manifest.json', 'src/lib/server/brain/prompt.md', 'src/lib/server/db/seed.sql']) {
      const r = selectE2e({ allE2e, state, changesByBase: since([f]) })
      expect(r.all, f).toBe(true)
      expect(r.why[A], f).toMatch(/no coverage record/)
    }
  })
  it('a recorded non-code file still selects only the files that touched it', () => {
    const s2 = { ...state, files: { ...state.files, [B]: { ...state.files[B], deps: [...state.files[B].deps, 'modules/drive/manifest.json'] } } }
    expect(selectE2e({ allE2e, state: s2, changesByBase: since(['modules/drive/manifest.json']) }).files).toEqual([B, C])
  })
  it('specs, unit tests and docs under runtime dirs never force a full run', () => {
    expect(selectE2e({ allE2e, state, changesByBase: since(['modules/email/service.spec.ts', 'src/lib/x.test.ts', 'modules/email/README.md']) }).files).toEqual([C])
  })
  it('a changed e2e file runs itself', () => {
    expect(selectE2e({ allE2e, state, changesByBase: since([B]) }).files).toContain(B)
  })
  it('code that ran at server start, a global trigger, or an unresolvable change runs every file on that base', () => {
    expect(selectE2e({ allE2e, state, changesByBase: since(['src/lib/kernel/boot.ts']) }).all).toBe(true)
    expect(selectE2e({ allE2e, state, changesByBase: since(['package-lock.json']) }).all).toBe(true)
    const g = selectE2e({ allE2e, state, changesByBase: since([], 'messages/en.json: cannot read it') })
    expect(g.all).toBe(true)
    expect(g.why[A]).toBe('messages/en.json: cannot read it')
  })
  it('startup code that also runs during tests is selected by the tests that run it, not globally', () => {
    const both = { ...state, startup: [...state.startup, 'src/lib/kernel/registry.ts'] }
    const r = selectE2e({ allE2e, state: both, changesByBase: since(['src/lib/kernel/registry.ts']) })
    expect(r.files).toEqual([A, B, C])
    expect(r.why[A]).toBe('it ran src/lib/kernel/registry.ts')
    expect(r.why[B]).toBe('it ran src/lib/kernel/registry.ts')
    // boot.ts ran only while the server started: no test's record can attribute it.
    expect(selectE2e({ allE2e, state: both, changesByBase: since(['src/lib/kernel/boot.ts']) }).why[A]).toBe('src/lib/kernel/boot.ts runs only when the server starts')
  })
  it('after a failed run, only what failed — and what changed since each file passed — runs again', () => {
    // A passed on c2 (the failing run); B failed there, so it still stands on c1.
    const after = { ...state, files: { ...state.files, [A]: { at: 'c2', deps: state.files[A].deps } } }
    const r = selectE2e({
      allE2e,
      state: after,
      changesByBase: {
        c1: { changed: ['modules/drive/service.ts', 'modules/email/service.ts'], global: null }, // the work, then the fix
        c2: { changed: ['modules/drive/service.ts'], global: null }, // only the fix
      },
    })
    expect(r.files).toEqual([B, C])
  })
  it('a changed file the test process itself imports (a helper, a $lib fixture) runs that file', () => {
    const testDeps = { [B]: ['src/routes/e2e/test-helpers.ts', 'src/lib/office/pdf/fixtures.ts'] }
    const r = selectE2e({ allE2e, state, changesByBase: since(['src/lib/office/pdf/fixtures.ts']), testDeps })
    expect(r.files).toEqual([B, C])
    expect(r.why[B]).toBe('it imports src/lib/office/pdf/fixtures.ts')
  })
  it('a changed module pin runs the files that ran that module\'s bundle, whatever version they ran', () => {
    const s2 = {
      ...state,
      files: {
        [A]: { ...state.files[A], deps: [...state.files[A].deps, 'modules-dist/recap/1.2.0/server.mjs'] },
        [B]: { ...state.files[B], deps: [...state.files[B].deps, 'modules-dist/drive/2.0.0/server.mjs', 'modules-dist/recapx/1.0.0/server.mjs'] },
      },
    }
    const r = selectE2e({ allE2e, state: s2, changesByBase: { c1: { changed: ['modules.lock.json'], global: null, modules: ['recap'] } } })
    expect(r.files).toEqual([A, C])
    expect(r.why[A]).toBe('it ran module recap (modules.lock.json pins a new release)')
  })
  it('a changed module pin no recorded run executed (a new module, a lost record) runs every file', () => {
    const r = selectE2e({ allE2e, state, changesByBase: { c1: { changed: ['modules.lock.json'], global: null, modules: ['recap'] } } })
    expect(r.all).toBe(true)
    expect(r.why[A]).toBe('modules.lock.json pins a new recap and no recorded e2e run executed it')
  })
  it('a file whose recorded commit is gone (no changes known for it) runs', () => {
    expect(selectE2e({ allE2e, state, changesByBase: {} }).files).toEqual(allE2e)
  })
})

describe('changedPins (modules.lock.json: which pinned module bundles changed)', () => {
  const pin = (version: string, sha: string) => ({ version, repo: 'hikaru90/ee-mod-x', sha256: sha.repeat(64) })
  const lock = (o: Record<string, unknown>) => JSON.stringify(o)
  it('a new version or bundle of a pinned module, an added and a removed module', () => {
    const before = lock({ recap: pin('1.2.0', 'a'), drive: pin('2.0.0', 'b'), demo: pin('1.0.0', 'c') })
    const after = lock({ recap: pin('1.2.1', 'd'), drive: pin('2.0.0', 'b'), calls: pin('1.0.0', 'e') })
    expect(changedPins(before, after)).toEqual({ modules: ['calls', 'demo', 'recap'] })
  })
  it('the same pins written differently change nothing', () => {
    expect(changedPins(lock({ recap: pin('1.2.0', 'a') }), `{\n  "recap": ${lock(pin('1.2.0', 'a'))}\n}\n`)).toEqual({ modules: [] })
  })
  it('a lock that is missing or does not parse is a global trigger, never a guess', () => {
    expect(changedPins(null, lock({}))).toHaveProperty('global')
    expect(changedPins(lock({}), '{ not json')).toHaveProperty('global')
  })
})

describe('selectE2e by changed lines (records that carry executed lines)', () => {
  const A = 'src/routes/e2e/a.e2e.ts'
  const B = 'src/routes/e2e/b.e2e.ts'
  const allE2e = [A, B]
  const shell = 'src/lib/components/app-shell.svelte'
  const state = {
    ...emptyE2eState(),
    files: {
      [A]: { at: 'c1', deps: [shell, 'src/lib/kernel/registry.ts'], lines: { [shell]: [[10, 20]] as [number, number][] } },
      [B]: { at: 'c1', deps: [shell], lines: { [shell]: [[30, 40]] as [number, number][] } },
    },
    importers: { [shell]: ['src/routes/+layout.svelte'] },
    inner: [shell, 'src/routes/+layout.svelte'],
    lineMaps: { c1: { fnLines: { [shell]: [[8, 50]] as [number, number][] }, importLines: { [shell]: [[1, 5]] as [number, number][] }, startupLines: {} } },
  }
  const at = (changed: string[], hunks: Record<string, { oldStart: number, oldCount: number, newStart: number, newCount: number }[]>, newImportLines = {}) => ({
    changesByBase: { c1: { changed, global: null } },
    linesByBase: { c1: { hunks, newImportLines } },
  })
  const h = (oldStart: number, oldCount = 1) => ({ oldStart, oldCount, newStart: oldStart, newCount: oldCount })
  it('a changed line inside a function runs only the tests that executed it', () => {
    const r = selectE2e({ allE2e, state, ...at([shell], { [shell]: [h(35)] }) })
    expect(r.files).toEqual([B])
    expect(r.why[B]).toBe(`it ran ${shell}:35`)
  })
  it('a changed line in a function no test executed runs nothing', () => {
    expect(selectE2e({ allE2e, state, ...at([shell], { [shell]: [h(45)] }) }).files).toEqual([])
  })
  it('import lines alone run nothing; a module-level line falls back to the file (and its importers)', () => {
    expect(selectE2e({ allE2e, state, ...at([shell], { [shell]: [h(3)] }, { [shell]: [[1, 5]] }) }).files).toEqual([])
    const r = selectE2e({ allE2e, state, ...at([shell], { [shell]: [h(60)] }) })
    expect(r.files).toEqual([A, B])
    expect(r.why[A]).toBe(`it ran ${shell}`)
  })
  it('a file without line maps (css, a record from before lines) is judged by the file', () => {
    const css = 'src/app.css'
    const s2 = { ...state, files: { ...state.files, [A]: { ...state.files[A], deps: [...state.files[A].deps, css] } } }
    expect(selectE2e({ allE2e, state: s2, ...at([css], { [css]: [h(2)] }) }).files).toEqual([A])
    const noLines = { ...state, files: { [A]: { at: 'c1', deps: [shell] }, [B]: { at: 'c1', deps: [] } } }
    expect(selectE2e({ allE2e, state: noLines, ...at([shell], { [shell]: [h(35)] }) }).files).toEqual([A])
  })
  it('a changed function line that ran only while the server started runs every file', () => {
    const boot = { ...state, lineMaps: { c1: { ...state.lineMaps.c1, startupLines: { [shell]: [[44, 46]] as [number, number][] } } } }
    const r = selectE2e({ allE2e, state: boot, ...at([shell], { [shell]: [h(45)] }) })
    expect(r.files).toEqual([A, B])
    expect(r.why[A]).toBe(`${shell}:45 runs only when the server starts`)
  })
})

describe('passedE2eFiles (Playwright JSON report)', () => {
  const t = (status: string) => ({ status, results: [] })
  const report = {
    errors: [],
    suites: [
      { file: 'src/routes/e2e/a.e2e.ts', specs: [{ tests: [t('expected'), t('skipped')] }], suites: [{ specs: [{ tests: [t('expected')] }] }] },
      { file: 'src/routes/e2e/b.e2e.ts', specs: [{ tests: [t('expected')] }], suites: [{ specs: [{ tests: [t('unexpected')] }] }] },
      { file: 'src/routes/e2e/f.e2e.ts', specs: [{ tests: [t('flaky')] }] },
    ],
  }
  it('a file passed when every test in it (nested describes too) passed or was skipped', () => {
    expect(passedE2eFiles(report)).toEqual(['src/routes/e2e/a.e2e.ts'])
  })
  it('a selected file the report does not list (every test filtered out, e.g. @release) passed with nothing run', () => {
    expect(passedE2eFiles(report, ['src/routes/e2e/a.e2e.ts', 'src/routes/e2e/b.e2e.ts', 'src/routes/e2e/release.e2e.ts'], { runOk: true })).toEqual(['src/routes/e2e/a.e2e.ts', 'src/routes/e2e/release.e2e.ts'])
  })
  it('an unlisted selected file counts only when the run exited cleanly (an interrupted run or max-failures stop never reaches it)', () => {
    const sel = ['src/routes/e2e/a.e2e.ts', 'src/routes/e2e/release.e2e.ts']
    expect(passedE2eFiles(report, sel, { runOk: false })).toEqual(['src/routes/e2e/a.e2e.ts'])
    expect(passedE2eFiles(report, sel, { runOk: true })).toEqual(sel)
  })
  it('an interrupted report vouches for no unlisted file even with a clean exit', () => {
    expect(passedE2eFiles({ ...report, status: 'interrupted' }, ['src/routes/e2e/release.e2e.ts'], { runOk: true })).toEqual(['src/routes/e2e/a.e2e.ts'])
  })
  it('a run-level error (global setup, a crashed worker) vouches for nothing', () => {
    expect(passedE2eFiles({ ...report, errors: [{ message: 'boom' }] }, ['src/routes/e2e/release.e2e.ts'])).toEqual([])
  })
})

describe('toE2eState (the single-base record before per-file bases)', () => {
  it('gives every recorded file the old base', () => {
    const old = { base: 'c0', map: { tests: { a: ['x'] }, startup: ['s'], importers: { x: ['y'] }, inner: ['x'] } }
    expect(toE2eState(old)).toEqual({ version: 2, files: { a: { at: 'c0', deps: ['x'] } }, startup: ['s'], importers: { x: ['y'] }, inner: ['x'], lineMaps: {} })
    expect(toE2eState(null)).toEqual(emptyE2eState())
    expect(toE2eState({ version: 2, files: {}, startup: [], importers: {}, inner: [] })).toEqual(emptyE2eState())
  })
})

describe('isVersionBump', () => {
  const pkg = (version: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ name: 'eigenenterprise', version, private: true, ...extra }, null, 2)
  const lock = (version: string, dep = '1.0.0') =>
    JSON.stringify({ name: 'eigenenterprise', version, lockfileVersion: 3, packages: { '': { name: 'eigenenterprise', version }, 'node_modules/x': { version: dep } } }, null, 2)
  it('is true when only the root version moved', () => {
    expect(isVersionBump('package.json', pkg('0.5.48'), pkg('0.5.49'))).toBe(true)
    expect(isVersionBump('package-lock.json', lock('0.5.48'), lock('0.5.49'))).toBe(true)
  })
  it('is false for any other change, another file, or unreadable JSON', () => {
    expect(isVersionBump('package.json', pkg('0.5.48'), pkg('0.5.49', { scripts: { a: 'b' } }))).toBe(false)
    expect(isVersionBump('package-lock.json', lock('0.5.48'), lock('0.5.49', '1.0.1'))).toBe(false)
    expect(isVersionBump('package.json', pkg('0.5.48'), pkg('0.5.48'))).toBe(false)
    expect(isVersionBump('package.json', null, pkg('0.5.49'))).toBe(false)
    expect(isVersionBump('package.json', pkg('0.5.48'), '{ broken')).toBe(false)
    expect(isVersionBump('ee/package.json', pkg('0.5.48'), pkg('0.5.49'))).toBe(false)
  })
})

describe('merging after a run', () => {
  it('e2e: files that passed get this commit and their new record, the rest keep theirs', () => {
    const old = { ...emptyE2eState(), files: { a: { at: 'c1', deps: ['x'] }, b: { at: 'c1', deps: ['y'] } }, importers: { x: ['p'] }, inner: ['x', 'y'], startup: ['s'] }
    const next = mergeE2eRun(old, {
      at: 'c2',
      passed: { a: ['z'] },
      startup: ['s2'],
      importers: { x: ['q'] },
      inner: ['z'],
      seen: ['x', 'z'],
    })
    expect(next.files).toEqual({ a: { at: 'c2', deps: ['z'] }, b: { at: 'c1', deps: ['y'] } })
    // Line maps are kept for every commit a file still stands on, and only those.
    const withLines = mergeE2eRun(
      { ...old, lineMaps: { c0: { fnLines: {}, importLines: {}, startupLines: {} }, c1: { fnLines: { f: [[1, 2]] }, importLines: {}, startupLines: {} } } },
      { at: 'c2', passed: { a: ['z'] }, lines: { a: { f: [[1, 1]] } }, lineMap: { fnLines: { f: [[1, 3]] }, importLines: {}, startupLines: {} }, startup: [], importers: {}, inner: [], seen: [] },
    )
    expect(Object.keys(withLines.lineMaps).sort()).toEqual(['c1', 'c2'])
    expect(withLines.files.a).toEqual({ at: 'c2', deps: ['z'], lines: { f: [[1, 1]] } })
    expect(next.startup).toEqual(['s2'])
    expect(next.importers).toEqual({ x: ['p', 'q'] })
    // x was seen and did not run inner code this time; y was not seen, keeps its old status
    expect(next.inner.sort()).toEqual(['y', 'z'])
  })
  it('unit: specs that ran replace their deps', () => {
    expect(mergeUnitDeps({ a: { reads: ['1'] }, b: { reads: ['2'] } }, { a: { reads: ['3'] } })).toEqual({ a: { reads: ['3'] }, b: { reads: ['2'] } })
  })
})

describe('toVitestState (per spec file last green commit)', () => {
  it('migrates the single-base record: every spec file gets that base, deps kept', () => {
    expect(toVitestState({ base: 'c1', deps: { a: { reads: ['x'] } } }, ['a', 'b'])).toEqual({
      version: 2,
      files: { a: 'c1', b: 'c1' },
      deps: { a: { reads: ['x'] } },
    })
  })
  it('no record: nothing recorded', () => {
    expect(toVitestState(null, ['a'])).toEqual({ version: 2, files: {}, deps: {} })
  })
  it('a per-file record is read as it is', () => {
    const s = { version: 2, files: { a: 'c1' }, deps: {} }
    expect(toVitestState(s, ['a', 'b'])).toEqual(s)
  })
})

describe('vitestBases', () => {
  it('groups the spec files by their last green commit; unrecorded files apart', () => {
    expect(vitestBases({ version: 2, files: { a: 'c1', b: 'c2', c: 'c1', gone: 'c3' }, deps: {} }, ['a', 'b', 'c', 'd'])).toEqual({
      byBase: { c1: ['a', 'c'], c2: ['b'] },
      unrecorded: ['d'],
    })
  })
})

describe('selectVitest (each spec file against the commit it last passed on)', () => {
  const state = { version: 2 as const, files: { a: 'c1', b: 'c1', c: 'c2', d: 'c3' }, deps: {} }
  const all = ['a', 'b', 'c', 'd', 'e']
  it('a global trigger selects only the specs at that base; the graph and extras the others', () => {
    const sel = selectVitest({
      allSpecs: all,
      state,
      byBase: {
        c1: { global: 'package.json can affect every test', affected: [] },
        c2: { global: null, affected: ['a', 'c'] },
        // c3 missing: the commit is gone
      },
    })
    expect(sel.files).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(sel.why).toEqual({
      a: 'package.json can affect every test',
      b: 'package.json can affect every test',
      c: 'it can see a change since c2',
      d: 'its last green commit c3 is gone',
      e: 'no green run recorded for this spec file',
    })
  })
  it('the graph of one base never selects a spec standing on another', () => {
    const sel = selectVitest({
      allSpecs: ['a', 'b', 'c'],
      state: { version: 2, files: { a: 'c1', b: 'c1', c: 'c2' }, deps: {} },
      byBase: { c1: { global: null, affected: ['c'] }, c2: { global: null, affected: [] } },
    })
    expect(sel.files).toEqual([])
  })
})

describe('passedVitestFiles (the per-file reporter)', () => {
  it('passed or skipped modules vouch; failed, pending or a run-level error do not', () => {
    const modules = [
      { file: 'a', state: 'passed' },
      { file: 'b', state: 'failed' },
      { file: 'c', state: 'skipped' },
      { file: 'd', state: 'pending' },
    ]
    expect(passedVitestFiles({ modules, errors: 0 })).toEqual(['a', 'c'])
    expect(passedVitestFiles({ modules, errors: 1 })).toEqual([])
  })
})

describe('mergeVitestRun', () => {
  it('passed specs get this commit and their deps; the rest keep theirs', () => {
    const old = { version: 2 as const, files: { a: 'c1', b: 'c1' }, deps: { a: { reads: ['1'] }, b: { reads: ['2'] } } }
    expect(mergeVitestRun(old, { at: 'c2', passed: ['a', 'n'], deps: { a: { reads: ['3'] }, b: { reads: ['9'] } } })).toEqual({
      version: 2,
      files: { a: 'c2', b: 'c1', n: 'c2' },
      deps: { a: { reads: ['3'] }, b: { reads: ['9'] } },
    })
  })
  it('drops spec files that no longer exist', () => {
    const old = { version: 2 as const, files: { a: 'c1', gone: 'c1' }, deps: { gone: {} } }
    expect(mergeVitestRun(old, { at: 'c2', passed: [], deps: {}, allSpecs: ['a'] })).toEqual({ version: 2, files: { a: 'c1' }, deps: {} })
  })
})
