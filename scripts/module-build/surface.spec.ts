import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { lockedBundleDir, readModulesLock } from '../modules-lock-file.mjs'
import { hostSpecifiersOf, isHostSpecifier, isServerExternal, moduleDirs } from './rules.mjs'
import { committedSpecifiers, generateSurface, surfaceContains, uiKitHostSpecifiers } from './surface.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')

describe('host surface generator', () => {
  it('is stable and matches the committed lock and generated TS', async () => {
    const a = await generateSurface()
    const b = await generateSurface()
    expect(a.lock).toBe(b.lock)
    expect(readFileSync(path.join(REPO, 'contracts/host-surface.lock.json'), 'utf8')).toBe(a.lock)
    expect(readFileSync(path.join(REPO, 'src/lib/module-host/surface.generated.ts'), 'utf8')).toBe(
      a.ts,
    )
    expect(a.ts).toMatch(new RegExp(`HOST_SURFACE_SHA256 =\\s*'${a.sha}'`))
  })

  it('keeps an earlier surface only while the current one still offers all of it', () => {
    const prev = { format: 1, clientBridges: ['a'], specifiers: { '$lib/x': ['m1', 'm2'] } }
    expect(surfaceContains({ ...prev, specifiers: { '$lib/x': ['m1', 'm2', 'm3'], '$lib/y': ['n'] } }, prev)).toBe(true)
    expect(surfaceContains({ ...prev, specifiers: { '$lib/x': ['m1'] } }, prev)).toBe(false)
    expect(surfaceContains({ ...prev, specifiers: {} }, prev)).toBe(false)
    expect(surfaceContains({ ...prev, clientBridges: ['b'] }, prev)).toBe(false)
    expect(surfaceContains({ ...prev, format: 2 }, prev)).toBe(false)
  })

  it('reads only what a module ships: a spec next to a route adds nothing and may import anything', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'surface-spec-'))
    try {
      mkdirSync(path.join(dir, 'routes/x'), { recursive: true })
      mkdirSync(path.join(dir, 'vendor/eigen-sdk'), { recursive: true })
      writeFileSync(path.join(dir, 'vendor/eigen-sdk/.sdk-version'), '{}')
      writeFileSync(path.join(dir, 'official.ts'), 'export {}\n')
      writeFileSync(path.join(dir, 'sample.json'), '{\n  "a": 1\n}\n')
      writeFileSync(path.join(dir, 'routes/x/+page.server.ts'), "import { a } from '$lib/shipped'\nexport const load = () => a\n")
      writeFileSync(
        path.join(dir, 'routes/x/page.svelte.spec.ts'),
        "import sample from '../../sample.json'\nimport { b } from '$lib/only-in-a-spec'\nconsole.log(sample, b)\n",
      )
      expect(await hostSpecifiersOf(dir)).toEqual(['$lib/shipped'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names every earlier surface it still offers in the generated TS', async () => {
    const { ts, compatible, compatibleJson } = await generateSurface()
    expect(readFileSync(path.join(REPO, 'contracts/host-surface.compatible.json'), 'utf8')).toBe(compatibleJson)
    for (const sha of Object.keys(compatible)) expect(ts).toContain(sha)
  })

  it('lists the fixture specifiers with their core export names', async () => {
    const { specifiers } = await generateSurface()
    expect(Object.keys(specifiers)).toEqual(
      expect.arrayContaining(['@sveltejs/kit', '$lib/server/db/context', '$app/paths']),
    )
    // $app/state, stores, navigation and forms are the server build's own stand-ins (SERVER_SHIMS),
    // never the core's request-bound copies.
    for (const spec of ['$app/state', '$app/stores', '$app/navigation', '$app/forms'])
      expect(Object.keys(specifiers)).not.toContain(spec)
    expect(specifiers['$lib/server/db/context']).toContain('getDb')
    expect(specifiers['@sveltejs/kit']).toEqual(expect.arrayContaining(['fail', 'json']))
  })

  it('every committed specifier is still read: by a pinned bundle (modules.lock.json) or a fixture or source module', async () => {
    // A specifier stays in the lock while a pinned bundle was built against it (surface.mjs committedSpecifiers).
    const fromSources = new Set<string>()
    for (const dir of moduleDirs()) for (const s of await hostSpecifiersOf(dir)) fromSources.add(s)
    for (const s of await uiKitHostSpecifiers()) fromSources.add(s)
    const bundles = readModulesLock().map((e: { id: string; version: string }) =>
      readFileSync(path.join(lockedBundleDir(e), 'server.mjs'), 'utf8'),
    )
    const unread = committedSpecifiers().filter((spec) => !fromSources.has(spec) && !bundles.some((b) => b.includes(JSON.stringify(spec))))
    expect(unread).toEqual([])
  })

  it('--check passes on the committed files', () => {
    const out = execFileSync(
      'node',
      [path.join(REPO, 'scripts/module-build/surface.mjs'), '--check'],
      {
        cwd: REPO,
        encoding: 'utf8',
      },
    )
    expect(out).toContain('up to date')
  })
})

describe('Svelte components never cross the host surface', () => {
  it('a core file that carries Svelte components (module-icon: @lucide/svelte) is bundled, not a host read', () => {
    expect(isHostSpecifier('$lib/shell/module-icon')).toBe(false)
    expect(isHostSpecifier('$lib/shell/title')).toBe(true)
  })

  it('a package that ships Svelte components is never external on the server', () => {
    expect(isServerExternal('@lucide/svelte/icons/palette')).toBe(false)
    expect(isServerExternal('svelte')).toBe(false)
    expect(isServerExternal('zod')).toBe(true)
  })
})
