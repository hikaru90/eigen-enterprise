import { describe, expect, it } from 'vitest'
import { specifiers } from '../templates/module-repo/scripts/check-imports.mjs'

describe('specifiers: import syntax only', () => {
  it('reads static, multi-line, bare, re-export and dynamic imports', () => {
    const src = `import { a,\n  b } from 'pkg-a'\nimport type { T } from "pkg-b"\nimport 'side-effect'\nexport * from './own'\nconst m = await import('pkg-c')`
    expect(specifiers(src).sort()).toEqual(['./own', 'pkg-a', 'pkg-b', 'pkg-c', 'side-effect'])
  })
  it('never reads a property, a string or prose that contains the word import (contacts.import)', () => {
    const src = [
      `await tools['contacts.import'].handler(humanCtx('x'), {})`,
      `expect(names).toEqual(['contacts.import', 'contacts.set_my_default_visibility'])`,
      `<a href="/m/email/people/import" data-testid="x">`,
      `// export rows the user can see, from 'user' tables`,
      `const label = 'user'`,
    ].join('\n')
    expect(specifiers(src)).toEqual([])
  })
})
