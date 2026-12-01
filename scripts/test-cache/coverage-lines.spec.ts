import { describe, expect, it } from 'vitest'
import { inlineSourceMap, prepareScript, scriptLines } from './coverage-lines.mjs'

// A generated module (what V8 runs) and a hand-made source map back to src/a.ts.
const gen = [
  '(function(){',
  'function used(x){ if (x) { return 1 } return 2 }',
  'function unused(){ return 3 }',
  'const A = 1',
  'const g = () => { try { return A } catch {} }',
  '})',
].join('\n')
const lineStart = (l: number) => gen.split('\n').slice(0, l).join('\n').length + (l > 0 ? 1 : 0)
const at = (l: number, text: string) => gen.split('\n')[l].indexOf(text)
const off = (l: number, text: string) => lineStart(l) + at(l, text)

// [genCol, sourceIndex, origLine0, origCol0]
const map = {
  version: 3 as const,
  sources: ['a.ts', '../node_modules/dep/index.js'],
  names: [],
  mappings: [
    [[0, 0, 0, 0]],
    [
      [at(1, 'function used'), 0, 9, 0], // line 10
      [at(1, 'if (x)'), 0, 10, 2], // line 11
      [at(1, 'return 1'), 0, 11, 4], // line 12 (13: a comment, no mapping)
      [at(1, 'return 2'), 0, 13, 2], // line 14
    ],
    [
      [at(2, 'function unused'), 0, 19, 0], // line 20
      [at(2, 'return 3'), 1, 4, 0], // a dependency's line
    ],
    [[0, 0, 29, 0]], // line 30, module level
    [
      [0, 0, 39, 0],
      [at(4, '() =>'), 0, 39, 10], // the export getter, line 40
    ],
    [[0, 0, 49, 0]],
  ],
}
const toRepoFile = (abs: string) => {
  const m = /^file:\/\/\/repo\/(.+)$/.exec(abs)
  return m && !m[1].startsWith('node_modules/') ? m[1] : null
}

function functions(blockCount: number, usedCount = 1) {
  return [
    { functionName: '', ranges: [{ startOffset: 0, endOffset: gen.length, count: 1 }] },
    {
      functionName: 'used',
      ranges: [
        { startOffset: off(1, 'function used'), endOffset: lineStart(2) - 1, count: usedCount },
        { startOffset: off(1, '{ return 1 }'), endOffset: off(1, ' return 2'), count: blockCount },
      ],
    },
    { functionName: 'unused', ranges: [{ startOffset: off(2, 'function unused'), endOffset: lineStart(3) - 1, count: 0 }] },
    { functionName: 'g', ranges: [{ startOffset: off(4, '() =>'), endOffset: lineStart(5) - 1, count: 3 }] },
  ]
}

describe('coverage-lines', () => {
  const prepared = prepareScript({ source: gen, map, mapUrl: 'file:///repo/src/a.ts', toRepoFile })

  it('maps executed blocks inside functions to original lines, skipping a branch that did not run', () => {
    expect(prepared).not.toBeNull()
    const out = scriptLines(prepared!, functions(0))
    // 12 is the branch that did not run; 13 has no mapping and executed code (14) borders it.
    expect(out.ran).toEqual({ 'src/a.ts': [[10, 11], [13, 14]] })
  })

  it('counts an unmapped line in a function as executed when a neighbouring mapped line ran', () => {
    const out = scriptLines(prepared!, functions(1))
    expect(out.ran).toEqual({ 'src/a.ts': [[10, 14]] })
  })

  it('an unmapped line between code that did not run is not executed', () => {
    // `used` did not run: 13 borders 12 and 14, neither executed.
    const out = scriptLines(prepared!, functions(0, 0))
    expect(out.ran).toEqual({})
    expect(out.fn['src/a.ts']).toEqual([[10, 14], [20, 20]])
  })

  it('reports the lines inside every function, executed or not, but not module level or export getters', () => {
    const out = scriptLines(prepared!, functions(0))
    expect(out.fn).toEqual({ 'src/a.ts': [[10, 14], [20, 20]] })
  })

  it('a function that did not run adds no executed lines', () => {
    const out = scriptLines(prepared!, functions(0, 0))
    expect(out.ran).toEqual({})
  })

  it('takes the outer function by its span, also when coverage lists only what ran since the last take', () => {
    // After a take V8 lists only the functions that ran since: here `used` alone. It is not
    // the module body even though it contains every listed function.
    const only = [functions(1)[1]]
    expect(scriptLines(prepared!, only).ran).toEqual({ 'src/a.ts': [[10, 14]] })
  })

  it('a mapped file without functions (a manifest, constants) has function lines [], not none', () => {
    const consts = 'const A = 1\nconst B = 2\n'
    const p = prepareScript({
      source: consts,
      map: { version: 3, sources: ['m.ts'], names: [], mappings: [[[0, 0, 0, 0]], [[0, 0, 1, 0]]] },
      mapUrl: 'file:///repo/src/m.ts',
      toRepoFile,
    })
    const out = scriptLines(p!, [{ ranges: [{ startOffset: 0, endOffset: consts.length, count: 1 }] }])
    expect(out).toEqual({ ran: {}, fn: { 'src/m.ts': [] } })
  })

  it('has nothing to prepare without mappings into the repo', () => {
    expect(prepareScript({ source: gen, map: { ...map, sources: ['../node_modules/x.js', '../node_modules/y.js'] }, mapUrl: 'file:///repo/src/a.ts', toRepoFile })).toBeNull()
  })

  it('reads the inline source map a module carries', () => {
    const m = { version: 3, sources: ['a.ts'], names: [], mappings: 'AAAA' }
    const src = `x()\n//# sourceURL=/repo/a.ts\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(m)).toString('base64')}\n`
    expect(inlineSourceMap(src)).toEqual(m)
    const charset = `x()\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(JSON.stringify(m)).toString('base64')}`
    expect(inlineSourceMap(charset)).toEqual(m)
    expect(inlineSourceMap('x()')).toBeNull()
  })
})
