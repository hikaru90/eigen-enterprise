import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coreApiVersion, MAX_FILES, specifiers, vendorSdk } from './sdk-vendor.mjs'

const COMMIT = 'a'.repeat(40)
const REPO = path.resolve(import.meta.dirname, '..')
let tmp: string
let source: string
let target: string
let core: string

const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'sdk-vendor-'))
  source = path.join(tmp, 'sdk')
  target = path.join(tmp, 'mod')
  core = path.join(tmp, 'core')
  mkdirSync(path.join(source, 'ui'), { recursive: true })
  writeFileSync(path.join(source, 'module-runtime.ts'), 'export const a = 1\n')
  writeFileSync(path.join(source, 'module-sdk.spec.ts'), 'core test\n')
  writeFileSync(path.join(source, 'ui', 'button.ts'), 'export const b = 2\n')
  mkdirSync(target)
  writeFileSync(path.join(target, 'release.json'), '{}')
  write(path.join(core, 'package.json'), JSON.stringify({ dependencies: { clsx: '^2.1.1' } }))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const plain = (extra = {}) => ({ source, target, coreApi: '1.0.0', commit: COMMIT, repo: core, shims: {}, ...extra })

describe('vendorSdk', () => {
  it('copies every file and subfolder except specs and records coreApi and commit', async () => {
    const files = await vendorSdk(plain({ coreApi: '1.2.3' }))
    expect(files).toEqual(['module-runtime.ts', 'ui/button.ts'])
    const dest = path.join(target, 'vendor/eigen-sdk')
    expect(readFileSync(path.join(dest, 'ui/button.ts'), 'utf8')).toBe('export const b = 2\n')
    expect(existsSync(path.join(dest, 'module-sdk.spec.ts'))).toBe(false)
    expect(readFileSync(path.join(dest, '.sdk-version'), 'utf8')).toBe('1.2.3\n')
    expect(readFileSync(path.join(dest, '.sdk-commit'), 'utf8')).toBe(`${COMMIT}\n`)
    expect(existsSync(path.join(dest, 'official/ui/core'))).toBe(false)
  })

  it('replaces the previous copy, so a file removed from the SDK disappears', async () => {
    mkdirSync(path.join(target, 'vendor/eigen-sdk'), { recursive: true })
    writeFileSync(path.join(target, 'vendor/eigen-sdk/stale.ts'), 'old')
    await vendorSdk(plain())
    expect(existsSync(path.join(target, 'vendor/eigen-sdk/stale.ts'))).toBe(false)
  })

  it('accepts a company module (module.yaml)', async () => {
    rmSync(path.join(target, 'release.json'))
    writeFileSync(path.join(target, 'module.yaml'), 'id: x\n')
    await expect(vendorSdk(plain())).resolves.toBeDefined()
  })

  it('fails loudly on a missing source', async () => {
    await expect(vendorSdk(plain({ source: path.join(tmp, 'nope') }))).rejects.toThrow(/SDK source .* does not exist/)
  })

  it('fails loudly on a missing target', async () => {
    await expect(vendorSdk(plain({ target: path.join(tmp, 'nope') }))).rejects.toThrow(/target .* does not exist/)
  })

  it('refuses a target that is not a module', async () => {
    rmSync(path.join(target, 'release.json'))
    await expect(vendorSdk(plain())).rejects.toThrow(/is not a module/)
  })

  it('refuses a bad coreApi or commit', async () => {
    await expect(vendorSdk(plain({ coreApi: '^1.0.0' }))).rejects.toThrow(/coreApi/)
    await expect(vendorSdk(plain({ commit: 'HEAD' }))).rejects.toThrow(/commit/)
  })
})

describe('vendorSdk: the office subpath (eigen-sdk/official/office)', () => {
  beforeEach(() => {
    write(path.join(source, 'official/office/xlsx/workbook.ts'), 'export const w = 1\n')
    write(path.join(source, 'official/office/xlsx/workbook.spec.ts'), 'core test\n')
  })

  it('is not vendored into a module that does not import it', async () => {
    write(path.join(target, 'index.ts'), "import { x } from 'eigen-sdk/official'\n")
    const files = await vendorSdk(plain())
    expect(files.some((f) => f.startsWith('official/office/'))).toBe(false)
    expect(existsSync(path.join(target, 'vendor/eigen-sdk/official/office'))).toBe(false)
  })

  it('is vendored (specs excluded) into a module whose code imports it', async () => {
    write(path.join(target, 'tools.ts'), "import { w } from 'eigen-sdk/official/office/xlsx/workbook'\n")
    const files = await vendorSdk(plain())
    expect(files).toContain('official/office/xlsx/workbook.ts')
    expect(existsSync(path.join(target, 'vendor/eigen-sdk/official/office/xlsx/workbook.spec.ts'))).toBe(false)
  })

  it('ignores imports inside vendor/ and node_modules/', async () => {
    write(path.join(target, 'node_modules/x/a.ts'), "import 'eigen-sdk/official/office/xlsx/workbook'\n")
    await vendorSdk(plain())
    expect(existsSync(path.join(target, 'vendor/eigen-sdk/official/office'))).toBe(false)
  })

  it('fails loudly when the module imports it but the SDK has no copy', async () => {
    rmSync(path.join(source, 'official/office'), { recursive: true })
    write(path.join(target, 'tools.ts'), "import { w } from 'eigen-sdk/official/office/xlsx/workbook'\n")
    await expect(vendorSdk(plain())).rejects.toThrow(/imports eigen-sdk\/official\/office, but the SDK source has no official\/office/)
  })

  it('refuses an SDK file outside the subpath that imports it', async () => {
    write(path.join(source, 'official/index.ts'), "export * from './office/xlsx/workbook'\n")
    write(path.join(target, 'tools.ts'), "import 'eigen-sdk/official/office/xlsx/workbook'\n")
    await expect(vendorSdk(plain())).rejects.toThrow(/only modules may import the office subpath/)
  })
})

describe('vendorSdk: the UI kit (a fixture core)', () => {
  const sdk = () => path.join(core, 'contracts/sdk')
  beforeEach(() => {
    write(path.join(sdk(), 'official/ui/index.ts'), "export { cn } from '$lib/utils.js'\nexport { enhance } from '$app/forms'\nexport type * from './types'\n")
    write(path.join(sdk(), 'official/ui/types.ts'), "export type { T } from '$lib/kit/types'\n")
    write(path.join(core, 'src/lib/utils.ts'), "import { clsx } from 'clsx'\nimport { deep } from '$lib/a/deep'\nexport const cn = () => clsx(deep)\n")
    write(path.join(core, 'src/lib/a/deep.ts'), "import { x } from './x'\nexport const deep = x\n")
    write(path.join(core, 'src/lib/a/x.ts'), 'export const x = 1\n')
    write(path.join(core, 'src/lib/kit/types.ts'), 'export type T = 1\n')
    write(path.join(core, 'src/lib/shims/forms.ts'), "import { x } from '$lib/a/x'\nexport const enhance = x\n")
  })
  const kit = (extra = {}) => vendorSdk({ source: sdk(), target, coreApi: '1.0.0', commit: COMMIT, repo: core, shims: { '$app/forms': 'src/lib/shims/forms.ts' }, ...extra })

  it('copies the transitive core sources, rewrites $lib to relative paths and writes a manifest with hashes', async () => {
    await kit()
    const dest = path.join(target, 'vendor/eigen-sdk')
    expect(readFileSync(path.join(dest, 'official/ui/index.ts'), 'utf8')).toContain("from './core/src/lib/utils.js'")
    expect(readFileSync(path.join(dest, 'official/ui/index.ts'), 'utf8')).toContain("from '$app/forms'")
    expect(readFileSync(path.join(dest, 'official/ui/core/src/lib/utils.ts'), 'utf8')).toContain("from './a/deep'")
    expect(readFileSync(path.join(dest, 'official/ui/core/src/lib/shims/forms.ts'), 'utf8')).toContain("from '../a/x'")
    const manifest = JSON.parse(readFileSync(path.join(dest, 'official/ui/core/manifest.json'), 'utf8'))
    expect(manifest.files.map((f: { source: string }) => f.source)).toEqual([
      'src/lib/a/deep.ts',
      'src/lib/a/x.ts',
      'src/lib/kit/types.ts',
      'src/lib/shims/forms.ts',
      'src/lib/utils.ts',
    ])
    expect(manifest.files[1].sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.shims).toEqual({ '$app/forms': 'official/ui/core/src/lib/shims/forms.ts' })
    expect(manifest.packages).toEqual({ clsx: '^2.1.1' })
    expect(manifest.commit).toBe(COMMIT)
  })

  it('fails loudly, naming the import, when the kit would reach server code', async () => {
    write(path.join(core, 'src/lib/a/x.ts'), "import { db } from '$lib/server/db'\nexport const x = db\n")
    write(path.join(core, 'src/lib/server/db.ts'), 'export const db = 1\n')
    await expect(kit()).rejects.toThrow(/would pull in src\/lib\/server\/db\.ts \(src\/lib\/a\/x\.ts imports \$lib\/server\/db/)
  })

  it('fails loudly on a $ import that is neither $lib nor an island shim', async () => {
    write(path.join(core, 'src/lib/a/x.ts'), "import { env } from '$env/dynamic/private'\nexport const x = env\n")
    await expect(kit()).rejects.toThrow(/imports \$env\/dynamic\/private/)
  })

  it('fails loudly when the kit would vendor more than the bounded set of files', async () => {
    // One past the bound, whatever the bound currently is.
    const over = MAX_FILES + 1
    const many = Array.from({ length: over }, (_, i) => `import './f${i}'`).join('\n')
    write(path.join(core, 'src/lib/a/x.ts'), `${many}\nexport const x = 1\n`)
    for (let i = 0; i < over; i++) write(path.join(core, `src/lib/a/f${i}.ts`), 'export {}\n')
    await expect(kit()).rejects.toThrow(/would vendor \d+ core files/)
  })

  it('refuses a $lib import from an SDK file outside the UI kit', async () => {
    write(path.join(sdk(), 'module-runtime.ts'), "import { x } from '$lib/a/x'\nexport const y = x\n")
    await expect(kit()).rejects.toThrow(/only the UI kit/)
  })

  it('compiles only the message keys the vendored files use', async () => {
    write(path.join(core, 'src/lib/a/x.ts'), "import { m } from '$lib/paraglide/messages.js'\nexport const x = () => [m.hello(), read(m.passed), { A: m.mapped }, item.m.notAKey]\n")
    let seen: { keys?: string[] } = {}
    write(path.join(core, 'project.inlang/settings.json'), JSON.stringify({ baseLocale: 'en', locales: ['en'], 'plugin.inlang.messageFormat': { pathPattern: './messages/{locale}.json' } }))
    write(path.join(core, 'messages/en.json'), JSON.stringify({ $schema: 's', hello: 'Hi', mapped: 'M', other: 'No', passed: 'P' }))
    await kit({
      compileParaglide: async (_repo: string, project: string, outdir: string) => {
        seen = { keys: Object.keys(JSON.parse(readFileSync(path.join(project, '..', 'messages/en.json'), 'utf8'))) }
        write(path.join(outdir, 'messages.js'), 'export const m = {}\n')
        write(path.join(outdir, '.gitignore'), '*\n')
        return '2.0.0'
      },
    })
    expect(seen.keys).toEqual(['$schema', 'hello', 'mapped', 'passed'])
    const dest = path.join(target, 'vendor/eigen-sdk/official/ui/core')
    expect(existsSync(path.join(dest, 'src/lib/paraglide/messages.js'))).toBe(true)
    expect(existsSync(path.join(dest, 'src/lib/paraglide/.gitignore'))).toBe(false)
    expect(readFileSync(path.join(dest, 'src/lib/a/x.ts'), 'utf8')).toContain("from '../paraglide/messages.js'")
    expect(JSON.parse(readFileSync(path.join(dest, 'manifest.json'), 'utf8')).generated.paraglide.messages).toEqual(['hello', 'mapped', 'passed'])
  })

  it('fails loudly when a vendored file names a message key the base catalog lacks', async () => {
    write(path.join(core, 'src/lib/a/x.ts'), "import { m } from '$lib/paraglide/messages.js'\nexport const x = { A: m.gone }\n")
    write(path.join(core, 'project.inlang/settings.json'), JSON.stringify({ baseLocale: 'en', locales: ['en'], 'plugin.inlang.messageFormat': { pathPattern: './messages/{locale}.json' } }))
    write(path.join(core, 'messages/en.json'), JSON.stringify({ $schema: 's', hello: 'Hi' }))
    await expect(kit({ compileParaglide: async () => '2.0.0' })).rejects.toThrow(/message gone is used by the vendored UI kit but missing/)
  })

  it("records the npm packages the SDK's own files import, with their @types range and the core's declaration file", async () => {
    write(path.join(sdk(), 'official/brand-theme.ts'), "import { parse } from 'culori'\nimport yaml from 'js-yaml'\nexport const p = [parse, yaml]\n")
    write(path.join(sdk(), 'core-api.ts'), 'export type A = {\n  "contacts.import": {\n    input: string\n  }\n}\n')
    write(path.join(core, 'package.json'), JSON.stringify({ dependencies: { clsx: '^2.1.1', culori: '^4.0.2', 'js-yaml': '^5' }, devDependencies: { '@types/js-yaml': '^4' } }))
    write(path.join(core, 'src/types/culori.d.ts'), "declare module 'culori' {}\n")
    await kit()
    const dest = path.join(target, 'vendor/eigen-sdk')
    const manifest = JSON.parse(readFileSync(path.join(dest, 'official/ui/core/manifest.json'), 'utf8'))
    expect(manifest.packages).toEqual({ '@types/js-yaml': '^4', clsx: '^2.1.1', culori: '^4.0.2', 'js-yaml': '^5' })
    expect(manifest.types.map((t: { path: string; source: string }) => [t.path, t.source])).toEqual([['types/culori.d.ts', 'src/types/culori.d.ts']])
    expect(readFileSync(path.join(dest, 'types/culori.d.ts'), 'utf8')).toContain("declare module 'culori'")
  })

  it('fails loudly when an SDK file imports a package the core does not declare', async () => {
    write(path.join(sdk(), 'official/brand-theme.ts'), "import { parse } from 'culori'\nexport const p = parse\n")
    await expect(kit()).rejects.toThrow(/imports the npm package culori, which the core neither declares nor has installed/)
  })
})

describe('vendorSdk: the real SDK into a temp module', () => {
  it('leaves no $lib/$app/$env import in vendor/eigen-sdk/ except the island shims the build provides', async () => {
    await vendorSdk({ source: path.join(REPO, 'contracts/sdk'), target, coreApi: coreApiVersion(), commit: COMMIT })
    const { shims } = JSON.parse(readFileSync(path.join(REPO, 'contracts/sdk/island-shims.json'), 'utf8'))
    const dest = path.join(target, 'vendor/eigen-sdk')
    const offending: string[] = []
    for (const file of walk(dest).filter((f) => /\.(ts|js|mjs|svelte)$/.test(f)))
      for (const spec of specifiers(readFileSync(file, 'utf8')))
        if (/^\$(lib|app|env)(\/|$)/.test(spec) && !shims.includes(spec)) offending.push(`${path.relative(dest, file)}: ${spec}`)
    expect(offending).toEqual([])
    const manifest = JSON.parse(readFileSync(path.join(dest, 'official/ui/core/manifest.json'), 'utf8'))
    expect(Object.keys(manifest.shims).sort()).toEqual([...shims].sort())
    for (const file of Object.values(manifest.shims) as string[]) expect(existsSync(path.join(dest, file))).toBe(true)
  }, 120_000)
})

describe('vendorSdk: module-facing locals (standalone, no core App.Locals)', () => {
  it('types event.locals.user from the SDK contract, so a module repo reads locals.user without the core app.d.ts', async () => {
    const ts = (await import('typescript')).default
    await vendorSdk({ source: path.join(REPO, 'contracts/sdk'), target, coreApi: coreApiVersion(), commit: COMMIT })
    const probe = path.join(target, 'probe.ts')
    writeFileSync(
      probe,
      [
        "import type { ModuleRequestEvent } from './vendor/eigen-sdk/official/ui/types'",
        "export const who = (locals: ModuleRequestEvent['locals']): string | undefined => locals.user?.id",
        "export const mail = (e: ModuleRequestEvent): string | undefined => e.locals.user?.email",
        '',
      ].join('\n'),
    )
    const program = ts.createProgram([probe], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2022,
      types: [],
      baseUrl: target,
      paths: { '@sveltejs/kit': [path.join(REPO, 'node_modules/@sveltejs/kit')], '*': [path.join(REPO, 'node_modules/*')] },
    })
    const errors = ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file?.fileName === probe)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
    expect(errors).toEqual([])
  }, 120_000)
})

describe('specifiers', () => {
  it('never reads a specifier across lines (a quoted "x.import" key in a type is no import)', () => {
    expect(specifiers('type A = {\n  "contacts.import": {\n    input: { "id": string }\n  }\n}\nimport "./side"\n')).toEqual(['./side'])
  })
})

describe('coreApiVersion', () => {
  it('reads the core contract lock', () => {
    expect(coreApiVersion()).toMatch(/^\d+\.\d+\.\d+$/)
  })
})
