import { describe, expect, it } from 'vitest'
import {
  emptyE2eState,
  expandChanged,
  globalTrigger,
  isVersionBump,
  mergeE2eRun,
  mergeUnitDeps,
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
  it('a file whose recorded commit is gone (no changes known for it) runs', () => {
    expect(selectE2e({ allE2e, state, changesByBase: {} }).files).toEqual(allE2e)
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
  it('a run-level error (global setup, a crashed worker) vouches for nothing', () => {
    expect(passedE2eFiles({ ...report, errors: [{ message: 'boom' }] })).toEqual([])
  })
})

describe('toE2eState (the single-base record before per-file bases)', () => {
  it('gives every recorded file the old base', () => {
    const old = { base: 'c0', map: { tests: { a: ['x'] }, startup: ['s'], importers: { x: ['y'] }, inner: ['x'] } }
    expect(toE2eState(old)).toEqual({ version: 2, files: { a: { at: 'c0', deps: ['x'] } }, startup: ['s'], importers: { x: ['y'] }, inner: ['x'] })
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
    expect(next.startup).toEqual(['s2'])
    expect(next.importers).toEqual({ x: ['p', 'q'] })
    // x was seen and did not run inner code this time; y was not seen, keeps its old status
    expect(next.inner.sort()).toEqual(['y', 'z'])
  })
  it('unit: specs that ran replace their deps', () => {
    expect(mergeUnitDeps({ a: { reads: ['1'] }, b: { reads: ['2'] } }, { a: { reads: ['3'] } })).toEqual({ a: { reads: ['3'] }, b: { reads: ['2'] } })
  })
})
