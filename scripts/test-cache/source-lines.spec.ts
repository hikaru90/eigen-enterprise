import { describe, expect, it } from 'vitest'
import { importLinesOf } from './source-lines.mjs'

describe('importLinesOf', () => {
  it('lists the lines of import declarations in TypeScript, multi-line ones whole', () => {
    const ts = [
      "import a from './a'",
      'import {',
      '  b,',
      "} from './b'",
      "import type { C } from './c'",
      'export const x = 1',
      "export { y } from './y'",
      'function f() {',
      "  return import('./z')",
      '}',
    ].join('\n')
    expect(importLinesOf('src/x.ts', ts)).toEqual([
      [1, 5],
    ])
  })

  it('reads both script blocks of a Svelte component', () => {
    const svelte = [
      '<script module>',
      "  import { m } from './m'",
      '</script>',
      '',
      '<script lang="ts">',
      "  import X from './X.svelte'",
      '  let n: number = $state(1)',
      "  import { y } from './y'",
      '</script>',
      '<p>{n}</p>',
    ].join('\n')
    expect(importLinesOf('src/C.svelte', svelte)).toEqual([[2, 2], [6, 6], [8, 8]])
  })

  it('has none for a file type it does not parse', () => {
    expect(importLinesOf('src/app.css', "@import 'x.css';")).toBeNull()
  })

  it('fails loud on a file it cannot parse', () => {
    expect(() => importLinesOf('src/C.svelte', '<script>{</script>')).toThrow()
  })
})
