import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { officialModuleIdsForRepo } from '$lib/module-host/source'

/**
 * An official module that left the core build (it has modules/<id>/release.json; plan/phase-module-releases.md)
 * is loaded from its bundle. If core code still imported it, the core build would carry a second copy with its
 * own state, and a module release would not reach that copy. So: no core file (src/**, specs and e2e aside)
 * imports a moved module. Core code reaches it through registry tools and events, like any module.
 */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
/** Every official module: built from modules/<id>/ (a release.json there) or pinned in modules.lock.json (its own repo). */
const moved = officialModuleIdsForRepo()

const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) out.push(...files(abs))
    // Specs, e2e and the test-only fixture files they share (test-fixtures.ts) may compose moved modules from source.
    else if (/\.(ts|js|mjs|svelte)$/.test(name) && !/\.(spec|e2e|test)\.|\.svelte\.spec\./.test(name) && name !== 'test-fixtures.ts') out.push(abs)
  }
  return out
}

/** Repo-relative import targets of `file` that land in modules/<id> (relative specifiers resolved). */
export function movedImports(file: string, source: string, ids: string[]): string[] {
  const hits: string[] = []
  for (const m of source.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3]
    if (!spec || !spec.startsWith('.')) continue
    const target = path.relative(root, path.resolve(path.dirname(file), spec)).split(path.sep).join('/')
    const id = /^modules\/([^/]+)/.exec(target)?.[1]
    if (id && ids.includes(id)) hits.push(`${path.relative(root, file)} → ${target}`)
  }
  return hits
}

describe('moved official modules stay out of the core build', () => {
  it('finds the moved modules (contacts was the pilot; it is pinned in modules.lock.json now)', () => {
    expect(moved).toContain('contacts')
  })
  it('no core file imports a moved module', () => {
    const hits = files(path.join(root, 'src')).flatMap((f) => movedImports(f, readFileSync(f, 'utf8'), moved))
    expect(hits).toEqual([])
  })
  it('the detector sees static, dynamic and side-effect imports, and ignores comments', () => {
    const f = path.join(root, 'src/lib/x.ts')
    const src = [
      "import { a } from '../../modules/contacts/service'",
      "const b = await import('../../modules/contacts/live')",
      "import '../../modules/contacts/side'",
      "export { c } from '../../modules/contacts'",
      '// see modules/contacts/service.ts',
      "import { d } from '../../modules/email/x'",
    ].join('\n')
    expect(movedImports(f, src, ['contacts'])).toHaveLength(4)
  })
})
