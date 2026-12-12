import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { officialModuleIds } from '../scripts/module-build/official-modules.mjs'

/**
 * R1 of plan/phase-module-repos.md: a module on the SDK imports the SDK through its one specifier
 * (`eigen-sdk/*`: contracts/sdk in the core, vendor/eigen-sdk in a module repo), its own files and
 * npm packages — never the core (`$lib/*`, `$app/*`, `$env/*`, any other repo path, a relative path
 * into contracts/ included) and never another module. Specs included: its tests run against the SDK test kernel.
 * Every official module left for its own repo (modules.lock.json, 2026-12-12): none has source here,
 * its repo's lint holds R1, and scripts/modules-lock.mjs fetch refuses a bundle built against a host
 * surface this core does not match. A module that is ever built from modules/<id>/ again (a
 * release.json there) is held to R1 here.
 */
const SDK_ONLY_MODULES: string[] = officialModuleIds()

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
/** The SDK's one specifier (svelte.config.js kit.alias; templates/module-repo tsconfig + vitest). */
const SDK_SPECIFIER = 'eigen-sdk'

const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) {
      if (name !== 'node_modules') out.push(...files(abs))
    } else if (/\.(ts|js|mjs|svelte)$/.test(name)) out.push(abs)
  }
  return out
}

/** The imports of `file` (module `id`) that break R1, as "file → specifier". */
export function boundaryBreaks(id: string, file: string, source: string): string[] {
  const moduleDir = path.join(root, 'modules', id)
  const hits: string[] = []
  for (const m of source.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3]
    if (!spec) continue
    const where = `${path.relative(root, file)} → ${spec}`
    if (spec.startsWith('$')) {
      hits.push(where)
      continue
    }
    if (spec === SDK_SPECIFIER || spec.startsWith(`${SDK_SPECIFIER}/`)) continue
    if (!spec.startsWith('.') && !spec.startsWith('/')) continue // an npm package or node:*
    const inOwn = !path.relative(moduleDir, path.resolve(path.dirname(file), spec)).startsWith('..')
    if (inOwn) continue
    hits.push(where)
  }
  return hits
}

describe('modules on the SDK import only the SDK, their own files and npm packages', () => {
  it('every official module built from modules/<id>/ (none: all come from their repos)', () => {
    const hits = SDK_ONLY_MODULES.flatMap((id) => files(path.join(root, 'modules', id)).flatMap((f) => boundaryBreaks(id, f, readFileSync(f, 'utf8'))))
    expect(hits).toEqual([])
  })

  it('the detector sees core, other-module and non-SDK repo imports (relative contracts/sdk paths too), static and dynamic, and lets eigen-sdk/* through', () => {
    const f = path.join(root, 'modules/contacts/x.ts')
    const src = [
      "import { a } from '$lib/kernel/errors'",
      "const b = await import('$lib/server/db')",
      "import type { C } from '../email/types'",
      "import { d } from '../../src/lib/kernel/types'",
      "import { e } from '../../contracts/official-module'",
      "import '$env/dynamic/private'",
      "import { old } from '../../contracts/sdk/official'",
      "import { old2 } from '../../contracts/sdk/official/test-kernel'",
      "import { ok } from 'eigen-sdk/official'",
      "import { ok2 } from 'eigen-sdk/official/test-kernel'",
      "import { own } from './types'",
      "import { z } from 'zod'",
      "import { randomUUID } from 'node:crypto'",
    ].join('\n')
    expect(boundaryBreaks('contacts', f, src)).toHaveLength(8)
  })
})
