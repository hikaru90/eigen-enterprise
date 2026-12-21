import { describe, expect, it } from 'vitest'
import { canonicalJson } from './canonical'

describe('canonicalJson', () => {
  it('sorts object keys by UTF-16 code units, at every depth, without whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,1]},"b":1}')
    // 'B' (0x42) < 'a' (0x61) < 'é' (0xe9) < '😀' (0xd83d …) in code units.
    expect(canonicalJson({ '😀': 1, é: 2, a: 3, B: 4 })).toBe('{"B":4,"a":3,"é":2,"😀":1}')
  })

  it('gives the same text for the same value whatever the key insertion order', () => {
    expect(canonicalJson({ x: 1, y: { p: true, q: 'z' } })).toBe(canonicalJson({ y: { q: 'z', p: true }, x: 1 }))
  })

  it('keeps array order and writes strings and numbers as JSON.stringify does', () => {
    expect(canonicalJson(['b', 'a', 'line\n"q"'])).toBe('["b","a","line\\n\\"q\\""]')
    expect(canonicalJson([0, -1.5, 1e21, true, false, null])).toBe('[0,-1.5,1e+21,true,false,null]')
    expect(canonicalJson(Object.create(null) as object)).toBe('{}')
  })

  it.each([
    ['undefined', undefined],
    ['undefined in an object', { a: undefined }],
    ['undefined in an array', [undefined]],
    ['a function', () => 1],
    ['a symbol', Symbol('s')],
    ['a bigint', 1n],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['a class instance', new (class Thing {})()],
  ])('throws on %s', (_label, value) => {
    expect(() => canonicalJson(value)).toThrow(TypeError)
  })
})
