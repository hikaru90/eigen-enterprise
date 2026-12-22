// modules.lock.json, its one schema (plan/phase-module-repos.md §3): which official modules come from
// their own repos (`<owner>/ee-mod-<id>`) instead of modules/<id>/. Read by scripts/modules-lock.mjs
// (release fetch) and by the running app (src/lib/module-host/module-repos.ts: where
// kernel.module_release_* find an extracted module's releases). No dependencies beyond node:fs/path,
// so both can import it.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..')
export const LOCK_FILE = path.join(REPO, 'modules.lock.json')
const ID = /^[a-z0-9][a-z0-9-]*$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]*$/
const HEX64 = /^[0-9a-f]{64}$/
const KEYS = 'repo,sha256,version'

/**
 * Validates a parsed lock; returns its entries sorted by id, or throws one error naming every problem.
 * @param {Record<string, Record<string, unknown> | null> | null} lock a parsed modules.lock.json (checked here)
 */
export function validateLock(lock) {
  if (!lock || typeof lock !== 'object' || Array.isArray(lock)) throw new Error('modules.lock.json must be a JSON object (id → { version, repo, sha256 })')
  const problems = []
  const entries = []
  for (const id of Object.keys(lock).sort()) {
    const e = lock[id]
    const at = `modules.lock.json "${id}"`
    if (!ID.test(id)) problems.push(`${at}: the id must match ${ID}`)
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      problems.push(`${at}: must be an object { version, repo, sha256 }`)
      continue
    }
    const keys = Object.keys(e).sort().join(',')
    if (keys !== KEYS) problems.push(`${at}: expected exactly version, repo, sha256 (got ${keys || 'nothing'})`)
    if (typeof e.version !== 'string' || !SEMVER.test(e.version)) problems.push(`${at}: version must be MAJOR.MINOR.PATCH`)
    if (typeof e.sha256 !== 'string' || !HEX64.test(e.sha256)) problems.push(`${at}: sha256 must be 64 lowercase hex characters`)
    const [owner, name, ...extra] = typeof e.repo === 'string' ? e.repo.split('/') : []
    if (extra.length || !owner || !OWNER.test(owner) || name !== `ee-mod-${id}`)
      problems.push(`${at}: repo must be <owner>/ee-mod-${id}`)
    // A wrong type is already a problem above (the whole lock throws); this only narrows the strings.
    if (typeof e.version === 'string' && typeof e.repo === 'string' && typeof e.sha256 === 'string')
      entries.push({ id, version: e.version, repo: e.repo, sha256: e.sha256 })
  }
  if (problems.length) throw new Error(problems.join('\n'))
  return entries
}

/** The validated entries of the core's modules.lock.json. A missing file is an error, never "empty". */
export function readModulesLock(file = LOCK_FILE) {
  if (!existsSync(file)) throw new Error(`${file} is missing (ship it as {} when no module is pinned)`)
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${err instanceof Error ? err.message : err}`, { cause: err })
  }
  return validateLock(parsed)
}

/**
 * Official modules the core already names (shell, decision kinds) that have no signed release yet: id →
 * repo. `npm run box` builds their main; scripts/release.sh refuses while one is left.
 * @returns {Record<string, string>}
 */
export function readModulesNext() {
  const next = JSON.parse(readFileSync(path.join(REPO, 'modules.next.json'), 'utf8'))
  const locked = new Set(readModulesLock().map((e) => e.id))
  for (const [id, repo] of Object.entries(next)) {
    if (!ID.test(id) || typeof repo !== 'string' || !repo.endsWith(`/ee-mod-${id}`)) throw new Error(`modules.next.json "${id}": must be <owner>/ee-mod-${id}`)
    if (locked.has(id)) throw new Error(`modules.next.json "${id}": is pinned in modules.lock.json, take it out here`)
  }
  return next
}

/**
 * Where the processes that run from the repository (specs, the core-api contract, `npm run ee`) find the
 * locked modules' verified bundles: `node scripts/modules-lock.mjs fetch --out .modules-locked` unpacks
 * them to <LOCKED_DIR>/<id>/<version>/ (gitignored). The release ships them in modules-dist/ instead.
 */
export const LOCKED_DIR = path.join(REPO, '.modules-locked')

/**
 * A lock entry's fetched bundle dir; throws (naming the fetch command) when it is not there.
 * @param {{ id: string, version: string }} entry
 * @param {string} [root]
 */
export function lockedBundleDir(entry, root = LOCKED_DIR) {
  const dir = path.join(root, entry.id, entry.version)
  if (!existsSync(path.join(dir, 'module.json')))
    throw new Error(
      `${entry.id}@${entry.version} (modules.lock.json) is not fetched to ${dir}: run node scripts/modules-lock.mjs fetch --out .modules-locked`,
    )
  return dir
}
