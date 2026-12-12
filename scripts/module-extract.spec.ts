import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkImports, specifiers } from '../templates/module-repo/scripts/check-imports.mjs'
import { classify, copyFileDeps, layTemplate, modulePackageJson } from './module-extract.mjs'

let tmp: string
let mod: string
const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(mod, rel)), { recursive: true })
  writeFileSync(path.join(mod, rel), text)
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'module-extract-'))
  mod = path.join(tmp, 'recap')
  mkdirSync(mod)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('specifiers', () => {
  it('finds static, re-export, side-effect and dynamic imports', () => {
    const text = [
      `import a from './a'`,
      `import type { B } from "../vendor/eigen-sdk/b.ts"`,
      `export { c } from 'drizzle-orm'`,
      `import 'node:fs'`,
      `const d = await import('./d')`,
    ].join('\n')
    expect(specifiers(text).sort()).toEqual(['../vendor/eigen-sdk/b.ts', './a', './d', 'drizzle-orm', 'node:fs'].sort())
  })
})

describe('checkImports (R1)', () => {
  it('accepts the SDK, own files, builtins, island shims and declared packages', () => {
    write('package.json', JSON.stringify({ devDependencies: { 'drizzle-orm': '1' } }))
    write('vendor/eigen-sdk/module-runtime.ts', `import { x } from '$lib/never-scanned'`)
    write('tools.ts', `import { m } from 'eigen-sdk/module-runtime'\nimport { eq } from 'drizzle-orm/sql'\nimport { readFileSync } from 'node:fs'`)
    write('routes/m/recap/+page.svelte', `<script>import { page } from '$app/state'</script>`)
    expect(checkImports(mod)).toEqual([])
  })

  it('refuses $lib, other core aliases, paths leaving the module and undeclared packages', () => {
    write('tools.ts', [`import { KernelError } from '$lib/kernel/errors'`, `import { env } from '$env/static/private'`, `import other from '../other/index.ts'`, `import postgres from 'postgres'`].join('\n'))
    const reasons = checkImports(mod).map((p: { spec: string; reason: string }) => `${p.spec}: ${p.reason}`)
    expect(reasons).toEqual([
      expect.stringMatching(/^\$lib\/kernel\/errors: core alias/),
      expect.stringMatching(/^\$env\/static\/private: core alias/),
      expect.stringMatching(/^\.\.\/other\/index\.ts: leaves the module directory/),
      expect.stringMatching(/^postgres: package "postgres" is not in package.json/),
    ])
  })

  it('fails loudly on a missing directory', () => {
    expect(() => checkImports(path.join(tmp, 'nope'))).toThrow(/is not a directory/)
  })
})

describe('classify', () => {
  it('refuses core reach and collects packages to declare', () => {
    write('a.ts', `import x from '$lib/x'\nimport v from 'vitest'\nimport p from '@scope/pkg/sub'`)
    const { refused, packages } = classify(checkImports(mod))
    expect(refused.map((p: { spec: string }) => p.spec)).toEqual(['$lib/x'])
    expect(packages).toEqual(['@scope/pkg', 'vitest'])
  })
})

describe('modulePackageJson', () => {
  const template = { name: 'ee-mod-__ID__', devDependencies: { vitest: '^4.1.3' } }
  it('names the repo and declares packages at the core versions', () => {
    const pkg = modulePackageJson('recap', ['drizzle-orm', 'vitest'], { dependencies: { 'drizzle-orm': '^0.44.0' }, devDependencies: { vitest: '^9' } }, template)
    expect(pkg.name).toBe('ee-mod-recap')
    expect(pkg.devDependencies).toEqual({ 'drizzle-orm': '^0.44.0', vitest: '^4.1.3' })
  })
  it("declares the vendored SDK's packages at the vendor manifest's ranges, the template's own winning", () => {
    const pkg = modulePackageJson('recap', [], { dependencies: {} }, template, { culori: '^4.0.2', vitest: '^0' })
    expect(pkg.devDependencies.culori).toBe('^4.0.2')
    expect(pkg.devDependencies.vitest).toBe(template.devDependencies.vitest)
  })

  it("declares the core's @types/<pkg> for each module package that has one (papaparse → @types/papaparse)", () => {
    const core = { dependencies: { papaparse: '^5.5.0', '@scope/lib': '^1' }, devDependencies: { '@types/papaparse': '^5.3.0', '@types/scope__lib': '^1.2' } }
    const pkg = modulePackageJson('drive', ['@scope/lib', 'papaparse'], core, template)
    expect(pkg.devDependencies['@types/papaparse']).toBe('^5.3.0')
    expect(pkg.devDependencies['@types/scope__lib']).toBe('^1.2')
    expect(Object.keys(pkg.devDependencies)).toEqual(['@scope/lib', '@types/papaparse', '@types/scope__lib', 'papaparse', 'vitest'])
  })

  it('refuses a package the core does not declare', () => {
    expect(() => modulePackageJson('recap', ['left-pad'], { dependencies: {} }, template)).toThrow(/left-pad/)
  })
})

describe('copyFileDeps', () => {
  it("copies each file: dependency from the core into the repo at the same relative path", () => {
    const core = path.join(tmp, 'core')
    mkdirSync(path.join(core, 'vendor'), { recursive: true })
    writeFileSync(path.join(core, 'vendor/xlsx-0.20.3.tgz'), 'tarball')
    const copied = copyFileDeps({ devDependencies: { xlsx: 'file:vendor/xlsx-0.20.3.tgz', vitest: '^4' } }, core, mod)
    expect(copied).toEqual([{ name: 'xlsx', path: 'vendor/xlsx-0.20.3.tgz', bytes: 7 }])
    expect(readFileSync(path.join(mod, 'vendor/xlsx-0.20.3.tgz'), 'utf8')).toBe('tarball')
  })

  it('fails loudly when the core has no such file', () => {
    expect(() => copyFileDeps({ devDependencies: { xlsx: 'file:vendor/nope.tgz' } }, tmp, mod)).toThrow(/xlsx: "file:vendor\/nope.tgz".*does not exist/)
  })

  it('refuses a file: dependency outside the core checkout', () => {
    expect(() => copyFileDeps({ dependencies: { x: 'file:../elsewhere.tgz' } }, path.join(tmp, 'core'), mod)).toThrow(/leaves the core checkout/)
  })
})

describe('layTemplate', () => {
  const REPO = path.resolve(import.meta.dirname, '..')
  const tpl = (rel: string, text: string) => {
    const file = path.join(tmp, 'tpl', rel)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }

  it('substitutes __ID__ in every file laid from the real template (README title included)', () => {
    write('official.ts', 'export {}\n')
    const laid = layTemplate(path.join(REPO, 'templates/module-repo'), mod, 'domains')
    expect(laid).toContain('README.md')
    // The README opens with a maintainer HTML comment; its first heading is the repo's title.
    expect(readFileSync(path.join(mod, 'README.md'), 'utf8').split('\n').find((l) => l.startsWith('# '))).toBe('# ee-mod-domains')
    for (const rel of laid) expect(readFileSync(path.join(mod, rel), 'utf8')).not.toMatch(/__[A-Z][A-Z0-9_]*__/)
    expect(readFileSync(path.join(mod, 'official.ts'), 'utf8')).toBe('export {}\n')
    expect(existsSync(path.join(mod, 'release.json'))).toBe(false)
  })

  it("keeps the module's own files", () => {
    tpl('README.md', '# ee-mod-__ID__\n')
    write('README.md', '# mine\n')
    expect(layTemplate(path.join(tmp, 'tpl'), mod, 'recap')).toEqual([])
    expect(readFileSync(path.join(mod, 'README.md'), 'utf8')).toBe('# mine\n')
  })

  it('fails loudly on an unknown placeholder in a laid file', () => {
    tpl('README.md', '# ee-mod-__ID__ by __OWNER__\n')
    expect(() => layTemplate(path.join(tmp, 'tpl'), mod, 'recap')).toThrow(/README.md: __OWNER__/)
  })

  it('fails loudly when a module file still carries __ID__', () => {
    tpl('a.txt', 'x\n')
    write('notes.md', 'ee-mod-__ID__\n')
    expect(() => layTemplate(path.join(tmp, 'tpl'), mod, 'recap')).toThrow(/notes.md: __ID__/)
  })

  it('refuses a malformed id', () => {
    tpl('a.txt', 'x\n')
    expect(() => layTemplate(path.join(tmp, 'tpl'), mod, '../x')).toThrow(/not a module id/)
  })
})

describe('templates/module-repo/tsconfig.json', () => {
  it("has the core's effective compilerOptions (tsconfig.json over .svelte-kit/tsconfig.json), but its own paths", () => {
    const root = path.resolve(import.meta.dirname, '..')
    const read = (rel: string) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'))
    const { paths: _p, rootDirs: _r, ...core } = { ...read('.svelte-kit/tsconfig.json').compilerOptions, ...read('tsconfig.json').compilerOptions }
    const { paths, ...template } = read('templates/module-repo/tsconfig.json').compilerOptions
    const norm = (o: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'sourceMap').map(([k, v]) => [k, typeof v === 'string' ? v.toLowerCase() : Array.isArray(v) ? v.map((x) => String(x).toLowerCase()) : v]).sort(([a], [b]) => a.localeCompare(b)))
    expect(norm(template)).toEqual(norm(core))
    expect(paths['eigen-sdk/*']).toEqual(['./vendor/eigen-sdk/*'])
  })
})
