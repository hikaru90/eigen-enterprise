import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROUTE_REDIRECT_PATHS } from './route-redirects'

/**
 * Code guard (round 6 X3b, cerberus 500s "getDb() was called outside an active request"): on a
 * client navigation SvelteKit runs every server load of the page at once and answers as soon as
 * one throws a redirect, without waiting for the others. The request DB then closes under the
 * layout loads still running. So a server load that may redirect must `await parent()` first,
 * and a URL that only redirects has no load at all (src/lib/server/route-redirects.ts).
 *
 * Purely structural: it reads each load's source text for the first `redirect(` and the first
 * `await parent()` / `await event.parent()`.
 */
const ROOT = process.cwd()

function serverLoadFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) serverLoadFiles(path, out)
    else if (name === '+page.server.ts' || name === '+layout.server.ts') out.push(path)
  }
  return out
}

const files = [
  ...serverLoadFiles(join(ROOT, 'src/routes')),
  ...readdirSync(join(ROOT, 'modules'))
    .map((m) => join(ROOT, 'modules', m, 'routes'))
    .filter((p) => {
      try {
        return statSync(p).isDirectory()
      } catch {
        return false
      }
    })
    .flatMap((p) => serverLoadFiles(p)),
].map((p) => relative(ROOT, p))

/** The root layout has no parent. */
const NO_PARENT = new Set(['src/routes/+layout.server.ts'])

/** The source of the exported load, up to the next top-level export. */
function loadSource(source: string): string | null {
  const start = source.search(/export (const load\b|async function load\b|function load\b)/)
  if (start < 0) return null
  const rest = source.slice(start + 1)
  const next = rest.search(/\nexport /)
  return next < 0 ? rest : rest.slice(0, next)
}

/** The URL path a route file serves: route groups dropped, module routes mounted at their root. */
function routePath(file: string): string {
  const dir = file.replace(/\/\+(page|layout)\.server\.ts$/, '')
  const inRoutes = dir.replace(/^src\/routes/, '').replace(/^modules\/[^/]+\/routes/, '')
  return inRoutes.replace(/\/\([^)]+\)/g, '').replace(/\/\[\.\.\.[^\]]+\]$/, '') || '/'
}

describe('server loads that redirect wait for their layouts first', () => {
  // Core routes only since the official modules moved to their own repos (modules.lock.json): 99 on
  // 2026-12-12. Module routes are checked in their repos, not here.
  it('found the route files', () => {
    expect(files.length).toBeGreaterThan(90)
  })

  it('every load that calls redirect( has awaited parent() before it', () => {
    const offenders = files.filter((file) => {
      if (NO_PARENT.has(file)) return false
      const body = loadSource(readFileSync(join(ROOT, file), 'utf8'))
      if (body === null) return false
      const redirectAt = body.indexOf('redirect(')
      if (redirectAt < 0) return false
      const parentAt = body.search(/await (event\.)?parent\(\)/)
      return parentAt < 0 || parentAt > redirectAt
    })
    expect(offenders).toEqual([])
  })

  it('a pure redirect has no server load file of its own (handle answers it)', () => {
    const pure = new Set(ROUTE_REDIRECT_PATHS)
    const leftovers = files.filter(
      (file) => file.endsWith('+page.server.ts') && pure.has(routePath(file)),
    )
    expect(leftovers).toEqual([])
  })
})
