import { describe, expect, it } from 'vitest'
import {
  classifyHunks,
  hunkLines,
  inRanges,
  mergeRanges,
  parseZeroContextDiff,
  rangesIntersect,
  testsHitByLines,
  toRanges,
} from './lines.mjs'

describe('ranges', () => {
  it('turns lines into merged inclusive ranges', () => {
    expect(toRanges([5, 1, 2, 3, 3, 9, 10])).toEqual([
      [1, 3],
      [5, 5],
      [9, 10],
    ])
    expect(toRanges([])).toEqual([])
  })
  it('merges overlapping and touching ranges', () => {
    expect(
      mergeRanges([
        [10, 12],
        [1, 2],
        [3, 4],
        [11, 20],
      ]),
    ).toEqual([
      [1, 4],
      [10, 20],
    ])
  })
  it('answers membership and intersection', () => {
    const r: [number, number][] = [
      [1, 3],
      [8, 9],
    ]
    expect(inRanges(r, 2)).toBe(true)
    expect(inRanges(r, 5)).toBe(false)
    expect(inRanges(r, 9)).toBe(true)
    expect(rangesIntersect(r, [[4, 7]])).toBe(null)
    expect(rangesIntersect(r, [[4, 8]])).toBe(8)
    expect(rangesIntersect([[1, 1]], [[1, 1]])).toBe(1)
  })
})

describe('parseZeroContextDiff', () => {
  it('reads hunks of modified, added, deleted and binary files', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -3 +3 @@ export function a() {',
      '-  return 1',
      '+  return 2',
      '@@ -10,0 +11,2 @@ function b() {',
      '+  one()',
      '+  two()',
      '@@ -20,2 +22,0 @@',
      '-  gone()',
      '-  gone2()',
      'diff --git a/src/new.ts b/src/new.ts',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/src/new.ts',
      '@@ -0,0 +1,2 @@',
      '+export const x = 1',
      '+export const y = 2',
      'diff --git a/src/old.ts b/src/old.ts',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/src/old.ts',
      '+++ /dev/null',
      '@@ -1,3 +0,0 @@',
      '-a',
      '-b',
      '-c',
      '\\ No newline at end of file',
      'diff --git a/static/logo.png b/static/logo.png',
      'index 5555555..6666666 100644',
      'Binary files a/static/logo.png and b/static/logo.png differ',
      'diff --git a/scripts/x.sh b/scripts/x.sh',
      'old mode 100644',
      'new mode 100755',
    ].join('\n')
    expect(parseZeroContextDiff(diff)).toEqual({
      'src/a.ts': [
        { oldStart: 3, oldCount: 1, newStart: 3, newCount: 1 },
        { oldStart: 10, oldCount: 0, newStart: 11, newCount: 2 },
        { oldStart: 20, oldCount: 2, newStart: 22, newCount: 0 },
      ],
      'src/new.ts': [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: 2 }],
      'src/old.ts': [{ oldStart: 1, oldCount: 3, newStart: 0, newCount: 0 }],
      'static/logo.png': [],
      'scripts/x.sh': [],
    })
  })

  it('does not take removed or added lines that look like headers for headers', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@',
      '--- a/not-a-header',
      '-@@ -9 +9 @@',
      '++++ b/not-a-header',
      '+diff --git a/x b/x',
    ].join('\n')
    expect(parseZeroContextDiff(diff)).toEqual({
      'src/a.ts': [{ oldStart: 1, oldCount: 2, newStart: 1, newCount: 2 }],
    })
  })

  it('reads quoted paths with spaces', () => {
    const diff = [
      'diff --git "a/src/my file.ts" "b/src/my file.ts"',
      '--- "a/src/my file.ts"',
      '+++ "b/src/my file.ts"',
      '@@ -1 +1 @@',
      '-a',
      '+b',
    ].join('\n')
    expect(Object.keys(parseZeroContextDiff(diff))).toEqual(['src/my file.ts'])
  })

  it('fails loud on output it cannot read', () => {
    expect(() =>
      parseZeroContextDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ nonsense @@\n'),
    ).toThrow(/hunk header/)
  })
})

describe('hunkLines', () => {
  it('is the replaced or removed old lines', () => {
    expect(hunkLines({ oldStart: 3, oldCount: 2, newStart: 3, newCount: 5 })).toEqual([[3, 4]])
  })
  it('is the lines around the insertion point for a pure insertion', () => {
    expect(hunkLines({ oldStart: 10, oldCount: 0, newStart: 11, newCount: 2 })).toEqual([[10, 11]])
  })
  it('is line 1 for an insertion at the top of the file', () => {
    expect(hunkLines({ oldStart: 0, oldCount: 0, newStart: 1, newCount: 2 })).toEqual([[1, 1]])
  })
})

describe('classifyHunks', () => {
  // lines 1-2 imports, 4-10 a function, 12 a module-level const
  const fnLines: [number, number][] = [[4, 10]]
  const importLines: [number, number][] = [[1, 2]]

  it('splits function, module-level and import-only lines', () => {
    const out = classifyHunks({
      hunks: [
        { oldStart: 5, oldCount: 2, newStart: 5, newCount: 2 }, // in the function
        { oldStart: 12, oldCount: 1, newStart: 12, newCount: 1 }, // module level
        { oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }, // an import, still an import
      ],
      fnLines,
      importLines,
      newImportLines: [[1, 2]],
    })
    expect(out).toEqual({ fn: [[5, 6]], moduleLevel: [[12, 12]], importOnly: [[1, 1]] })
  })

  it('takes an import replaced by other code for module level', () => {
    const out = classifyHunks({
      hunks: [{ oldStart: 2, oldCount: 1, newStart: 2, newCount: 1 }],
      fnLines,
      importLines,
      newImportLines: [[1, 1]],
    })
    expect(out).toEqual({ fn: [], moduleLevel: [[2, 2]], importOnly: [] })
  })

  it('takes code inserted between imports for module level unless the new lines are imports', () => {
    const insert = { oldStart: 1, oldCount: 0, newStart: 2, newCount: 1 }
    expect(classifyHunks({ hunks: [insert], fnLines, importLines, newImportLines: [[1, 2]] })).toEqual({
      fn: [],
      moduleLevel: [],
      importOnly: [[1, 2]],
    })
    expect(classifyHunks({ hunks: [insert], fnLines, importLines, newImportLines: [[1, 1]] })).toEqual({
      fn: [],
      moduleLevel: [[1, 2]],
      importOnly: [],
    })
  })

  it('without the new side imports nothing is import-only', () => {
    const out = classifyHunks({
      hunks: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
      fnLines,
      importLines,
    })
    expect(out).toEqual({ fn: [], moduleLevel: [[1, 1]], importOnly: [] })
  })

  it('a hunk across a function edge is both', () => {
    const out = classifyHunks({
      hunks: [{ oldStart: 10, oldCount: 3, newStart: 10, newCount: 1 }],
      fnLines,
      importLines,
      newImportLines: [[1, 2]],
    })
    expect(out).toEqual({ fn: [[10, 10]], moduleLevel: [[11, 12]], importOnly: [] })
  })

  it('a deleted import with nothing in its place is import-only', () => {
    const out = classifyHunks({
      hunks: [{ oldStart: 2, oldCount: 1, newStart: 1, newCount: 0 }],
      fnLines,
      importLines,
      newImportLines: [[1, 1]],
    })
    expect(out).toEqual({ fn: [], moduleLevel: [], importOnly: [[2, 2]] })
  })
})

describe('testsHitByLines', () => {
  const fnLines = { 'src/page.svelte': [[1, 40]] as [number, number][], 'src/lib/a.ts': [[5, 20]] as [number, number][] }
  const importLines = { 'src/page.svelte': [] as [number, number][], 'src/lib/a.ts': [[1, 2]] as [number, number][] }
  const testLines = {
    'src/routes/e2e/one.e2e.ts': { 'src/page.svelte': [[1, 10]] as [number, number][], 'src/lib/a.ts': [[5, 8]] as [number, number][] },
    'src/routes/e2e/two.e2e.ts': { 'src/page.svelte': [[1, 10], [30, 35]] as [number, number][] },
    'src/routes/e2e/three.e2e.ts': {},
  }

  it('selects only the tests that executed a changed function line, with file:line', () => {
    const out = testsHitByLines({
      hunksByFile: { 'src/page.svelte': [{ oldStart: 32, oldCount: 1, newStart: 32, newCount: 1 }] },
      testLines,
      fnLines,
      importLines,
      newImportLines: {},
    })
    expect(out).toEqual({
      tests: { 'src/routes/e2e/two.e2e.ts': 'it ran src/page.svelte:32' },
      moduleLevel: [],
      importOnly: [],
      unmapped: [],
    })
  })

  it('a changed line in a function nobody ran selects nothing', () => {
    const out = testsHitByLines({
      hunksByFile: { 'src/page.svelte': [{ oldStart: 20, oldCount: 2, newStart: 20, newCount: 2 }] },
      testLines,
      fnLines,
      importLines,
      newImportLines: {},
    })
    expect(out.tests).toEqual({})
  })

  it('hands module-level and import-only hunks back, and files without line data as unmapped', () => {
    const out = testsHitByLines({
      hunksByFile: {
        'src/lib/a.ts': [
          { oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 },
          { oldStart: 3, oldCount: 1, newStart: 3, newCount: 1 },
          { oldStart: 6, oldCount: 0, newStart: 7, newCount: 1 },
        ],
        'src/app.css': [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
        'static/logo.png': [],
      },
      testLines,
      fnLines,
      importLines,
      newImportLines: { 'src/lib/a.ts': [[1, 2]] },
    })
    expect(out).toEqual({
      tests: { 'src/routes/e2e/one.e2e.ts': 'it ran src/lib/a.ts:6' },
      moduleLevel: [{ file: 'src/lib/a.ts', lines: [[3, 3]] }],
      importOnly: [{ file: 'src/lib/a.ts', lines: [[1, 1]] }],
      unmapped: ['src/app.css', 'static/logo.png'],
    })
  })
})
