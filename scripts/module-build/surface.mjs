#!/usr/bin/env node
// Host surface generator (plan/phase-module-releases.md §9): what official-module server code may
// read from the running core. Writes contracts/host-surface.lock.json and
// src/lib/module-host/surface.generated.ts; `--check` exits 1 when either is stale.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { format, resolveConfig } from 'prettier'
import {
  HOST_SURFACE_FORMAT,
  ISLAND_CLIENT_SERVICES,
  LOCK_PATH,
  REPO,
  SURFACE_TS_PATH,
  exportNamesOf,
  hostSpecifiersFrom,
  hostSpecifiersOf,
  moduleDirs,
} from './rules.mjs'
import { UI_KIT_SPECIFIERS } from './ui-kit.mjs'

/**
 * The specifiers the committed lock lists. The official modules pinned in modules.lock.json were built
 * against this surface (their module.json embeds its sha256; the loader and modules-lock.mjs fetch
 * refuse any other), and since 2026-12-12 none of them has source here to derive it from: so a
 * specifier in the lock stays in it. Only a source module (or a fixture) adds one; dropping one is a
 * new surface every pinned bundle must be rebuilt against (plan/phase-module-repos.md step 6).
 * surface.spec.ts checks that every listed specifier is still read by a pinned bundle or a fixture.
 */
export function committedSpecifiers() {
  if (!existsSync(LOCK_PATH)) return []
  return Object.keys(JSON.parse(readFileSync(LOCK_PATH, 'utf8')).specifiers ?? {})
}

/**
 * Earlier host surfaces this core still offers in full (contracts/host-surface.compatible.json):
 * { "<sha256 of an earlier lock>": "<why it is still offered>" }. A pinned bundle built against one
 * of them loads unchanged (src/lib/module-host/loader.ts, scripts/modules-lock.mjs), so adding a
 * core export (e.g. a new message key in $lib/paraglide/messages.js) no longer forces every pinned
 * module to be rebuilt. Only this generator writes the file, and only after checking that the
 * previous lock is contained in the new one (same format + client bridges, every specifier and every
 * export name still there). A surface that drops or renames anything clears the list: then every
 * pinned bundle tied to an older surface must be rebuilt (plan/phase-module-repos.md step 6).
 */
export const COMPATIBLE_PATH = path.join(REPO, 'contracts/host-surface.compatible.json')

export function readCompatible() {
  return existsSync(COMPATIBLE_PATH) ? JSON.parse(readFileSync(COMPATIBLE_PATH, 'utf8')) : {}
}

/** Does `next` (a parsed lock) offer everything `prev` offered? */
export function surfaceContains(next, prev) {
  if (next.format !== prev.format) return false
  if (JSON.stringify(next.clientBridges) !== JSON.stringify(prev.clientBridges)) return false
  for (const [spec, names] of Object.entries(prev.specifiers ?? {})) {
    const have = new Set(next.specifiers?.[spec] ?? [])
    if (!next.specifiers?.[spec]) return false
    for (const n of names) if (!have.has(n)) return false
  }
  return true
}

/** The kernel's UI kit is built like module code: what its components read of the core is on the surface too. */
export function uiKitHostSpecifiers() {
  const files = Object.values(UI_KIT_SPECIFIERS.server).filter((f) => path.isAbsolute(f))
  return hostSpecifiersFrom(files, path.join(REPO, 'contracts/sdk'))
}

/** The lock (and the generated TS) as they should be: the committed specifiers plus what module sources, fixtures and the UI kit read, with the core's current export names. */
export async function generateSurface() {
  const specs = new Set(committedSpecifiers())
  for (const dir of moduleDirs()) for (const s of await hostSpecifiersOf(dir)) specs.add(s)
  for (const s of await uiKitHostSpecifiers()) specs.add(s)
  const specifiers = {}
  for (const spec of [...specs].sort()) specifiers[spec] = await exportNamesOf(spec)
  // Prettier-formatted, so `npm run format` never changes the bytes the sha covers.
  const pretty = async (text, file) =>
    format(text, { ...(await resolveConfig(file)), filepath: file })
  const lock = await pretty(
    JSON.stringify({
      format: HOST_SURFACE_FORMAT,
      clientBridges: ISLAND_CLIENT_SERVICES,
      specifiers,
    }),
    LOCK_PATH,
  )
  const sha = createHash('sha256').update(lock).digest('hex')
  // The earlier surfaces still offered in full: the committed lock joins them when this one only adds.
  let compatible = readCompatible()
  if (existsSync(LOCK_PATH)) {
    const prevBytes = readFileSync(LOCK_PATH)
    const prevSha = createHash('sha256').update(prevBytes).digest('hex')
    if (prevSha !== sha) {
      if (surfaceContains(JSON.parse(lock), JSON.parse(prevBytes.toString('utf8'))))
        compatible = { ...compatible, [prevSha]: 'contained in the current surface (additions only)' }
      else compatible = {}
    }
  }
  delete compatible[sha]
  const compatibleJson = await pretty(JSON.stringify(compatible), COMPATIBLE_PATH)
  // Packages before $-aliases (the import order eslint's perfectionist wants).
  const keys = Object.keys(specifiers).sort(
    (a, b) => Number(a.startsWith('$')) - Number(b.startsWith('$')) || a.localeCompare(b),
  )
  const ts = await pretty(
    [
      '// GENERATED by scripts/module-build/surface.mjs (plan/phase-module-releases.md §9). Do not edit.',
      '// The host surface: every core module official-module code imports, by specifier.',
      "import type { HostSurface } from '../../../contracts/official-module'",
      ...keys.map((k, i) => `import * as s${i} from '${k}'`),
      '',
      'export const HOST_SURFACE: HostSurface = {',
      ...keys.map((k, i) => `  '${k}': s${i},`),
      '}',
      '/** sha256 of contracts/host-surface.lock.json; every bundle carries the one it was built against. */',
      `export const HOST_SURFACE_SHA256 = '${sha}'`,
      '/** Earlier surfaces this core still offers in full (contracts/host-surface.compatible.json): a bundle built against one loads too. */',
      `export const HOST_SURFACE_COMPATIBLE: readonly string[] = ${JSON.stringify(Object.keys(compatible).sort())}`,
      '',
    ].join('\n'),
    SURFACE_TS_PATH,
  )
  return { lock, ts, sha, specifiers, compatible, compatibleJson }
}

/** sha256 of the committed lock file bytes (what a bundle embeds). Throws when the lock is missing. */
export function lockSha() {
  if (!existsSync(LOCK_PATH))
    throw new Error(`${LOCK_PATH} is missing: run node scripts/module-build/surface.mjs`)
  return createHash('sha256').update(readFileSync(LOCK_PATH)).digest('hex')
}

export function readLock() {
  return JSON.parse(readFileSync(LOCK_PATH, 'utf8'))
}

async function main() {
  const check = process.argv.includes('--check')
  const { lock, ts, compatibleJson } = await generateSurface()
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null)
  if (check) {
    const stale = [
      [LOCK_PATH, lock],
      [SURFACE_TS_PATH, ts],
      [COMPATIBLE_PATH, compatibleJson],
    ].filter(([p, want]) => read(p) !== want)
    if (stale.length) {
      for (const [p] of stale) console.error(`stale: ${path.relative(REPO, p)}`)
      console.error('run: node scripts/module-build/surface.mjs')
      process.exit(1)
    }
    console.log('host surface up to date')
    return
  }
  writeFileSync(LOCK_PATH, lock)
  writeFileSync(SURFACE_TS_PATH, ts)
  writeFileSync(COMPATIBLE_PATH, compatibleJson)
  console.log(`wrote ${path.relative(REPO, LOCK_PATH)}, ${path.relative(REPO, SURFACE_TS_PATH)} and ${path.relative(REPO, COMPATIBLE_PATH)}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
