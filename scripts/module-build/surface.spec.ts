import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateSurface } from './surface.mjs'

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
