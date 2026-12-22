#!/usr/bin/env node
// modules.lock.json (plan/phase-module-repos.md §3): the official modules a core release takes from
// their own repos' signed release assets instead of building modules/<id>/ from source.
//   { "<id>": { "version": "1.2.0", "repo": "hikaru90/ee-mod-<id>", "sha256": "<hex of <id>-<version>.tar.gz>" } }
// A module not in the lock builds from source exactly as before (scripts/module-build/build.mjs --all).
//
//   node scripts/modules-lock.mjs validate
//   node scripts/modules-lock.mjs fetch --out <dir>        download (gh), verify, unpack to <dir>/<id>/<version>/
//   node scripts/modules-lock.mjs distribute --from <dir> --dist <modules-dist>
//                                                          copy fetched bundles into the dist root, pin DISTRIBUTION.json
//
// fetch trusts a release only when: the tarball's sha256 is the lock's; SHA256SUMS is signed by the
// release key or its backup (ee/src/release-key.ts, the box's own check) and lists the same sha256; the
// archive holds only relative paths that stay inside the target; module.json names the lock's id and
// version and, unless it is on the SDK only (usesHostSurface: false, contracts/official-module.ts),
// embeds this core's host surface (contracts/host-surface.lock.json), since the loader refuses any other. Any failure stops the release.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { trustedManifest } from '../ee/src/release-key.ts'
import { LOCK_FILE, readModulesLock, validateLock } from './modules-lock-file.mjs'

export { LOCK_FILE, readModulesLock, validateLock }

const REPO = path.resolve(import.meta.dirname, '..')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
export const tarballName = (id, version) => `${id}-${version}.tar.gz`

/** sha256 of this core's host-surface lock bytes: what a loadable bundle's module.json embeds. */
export function hostSurfaceSha(repo = REPO) {
  return sha256(readFileSync(path.join(repo, 'contracts/host-surface.lock.json')))
}

/**
 * Every host surface a pinned bundle may be built against: this core's, then the earlier ones it still
 * offers in full (contracts/host-surface.compatible.json, written by scripts/module-build/surface.mjs).
 */
export function acceptedHostSurfaces(repo = REPO) {
  const file = path.join(repo, 'contracts/host-surface.compatible.json')
  const earlier = existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))) : []
  return [hostSurfaceSha(repo), ...earlier]
}

/** Throws unless every path in the archive is relative and stays inside its target. */
export function checkArchivePaths(paths) {
  for (const p of paths) {
    const clean = p.replace(/^\.\//, '')
    if (!clean) continue
    if (clean.startsWith('/') || clean.split('/').includes('..'))
      throw new Error(`the archive holds "${p}", a path outside its target`)
  }
}

/**
 * Checks one downloaded release against its lock entry. `files` = { tarball: Buffer, sums: string,
 * signature: string }. `manifest` defaults to the release-key check the box itself uses.
 */
export function verifyLocked(entry, files, manifest = trustedManifest) {
  const name = tarballName(entry.id, entry.version)
  const got = sha256(files.tarball)
  if (got !== entry.sha256)
    throw new Error(`${entry.repo} ${name}: sha256 ${got} is not the ${entry.sha256} modules.lock.json pins`)
  let trusted
  try {
    trusted = manifest(files.sums, files.signature)
  } catch (err) {
    throw new Error(`${entry.repo} ${name}: SHA256SUMS is not signed by the release key: ${err instanceof Error ? err.message : err}`, { cause: err })
  }
  trusted.check(name, got)
}

/**
 * Throws unless the unpacked module.json is the lock entry's and fits this core's host surface. A bundle
 * on the SDK only (usesHostSurface: false) carries no hostSurface and is not tied to one; the loader
 * checks its coreApi range.
 */
export function checkModuleJson(entry, moduleJson, surfaceShas) {
  const accepted = Array.isArray(surfaceShas) ? surfaceShas : [surfaceShas]
  if (moduleJson.id !== entry.id || moduleJson.version !== entry.version)
    throw new Error(`${entry.repo}: module.json is ${moduleJson.id}@${moduleJson.version}, not the ${entry.id}@${entry.version} modules.lock.json pins`)
  if (moduleJson.usesHostSurface === false) {
    if (moduleJson.hostSurface !== undefined)
      throw new Error(`${entry.id}@${entry.version}: module.json says usesHostSurface: false but carries a hostSurface; the bundle is inconsistent`)
    return
  }
  if (moduleJson.usesHostSurface !== undefined && moduleJson.usesHostSurface !== true)
    throw new Error(`${entry.id}@${entry.version}: module.json usesHostSurface must be true or false`)
  if (!accepted.includes(moduleJson.hostSurface))
    throw new Error(
      `${entry.id}@${entry.version} was built against host surface ${moduleJson.hostSurface}, this core has ${accepted[0]}` +
        (accepted.length > 1 ? ` (and still offers ${accepted.slice(1).join(', ')})` : '') +
        ': ' +
        `the loader would refuse it. Re-vendor the SDK in ${entry.repo}, release a new version and update modules.lock.json`,
    )
}

/** Downloads one release's three files with the GitHub CLI (private repos need its auth). */
function ghDownload(entry, dir) {
  const tag = `v${entry.version}`
  const name = tarballName(entry.id, entry.version)
  try {
    execFileSync('gh', ['--version'], { stdio: 'ignore' })
  } catch {
    throw new Error('the GitHub CLI (gh) is not installed; modules.lock.json releases are downloaded with it')
  }
  for (const pattern of [name, 'SHA256SUMS', 'SHA256SUMS.sig']) {
    try {
      execFileSync('gh', ['release', 'download', tag, '--repo', entry.repo, '--dir', dir, '--pattern', pattern], { stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (err) {
      const why = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr).trim() : String(err)
      throw new Error(`downloading ${pattern} of ${entry.repo} ${tag} failed: ${why}`, { cause: err })
    }
  }
  return {
    tarball: readFileSync(path.join(dir, name)),
    sums: readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8'),
    signature: readFileSync(path.join(dir, 'SHA256SUMS.sig'), 'utf8'),
  }
}

/** fetch: every lock entry, verified and unpacked to <out>/<id>/<version>/. Returns the entries. */
export function fetchLocked({ out, lock = readModulesLock(), download = ghDownload, surfaceSha = acceptedHostSurfaces() }) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  for (const entry of lock) {
    const tmp = mkdtempSync(path.join(tmpdir(), `ee-lock-${entry.id}-`))
    try {
      const files = download(entry, tmp)
      verifyLocked(entry, files)
      const archive = path.join(tmp, tarballName(entry.id, entry.version))
      writeFileSync(archive, files.tarball)
      checkArchivePaths(execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).split('\n'))
      const dest = path.join(out, entry.id, entry.version)
      mkdirSync(dest, { recursive: true })
      execFileSync('tar', ['-xzf', archive, '-C', dest])
      const mj = path.join(dest, 'module.json')
      if (!existsSync(mj)) throw new Error(`${entry.repo} ${tarballName(entry.id, entry.version)} has no module.json`)
      checkModuleJson(entry, JSON.parse(readFileSync(mj, 'utf8')), surfaceSha)
      console.log(`✓ ${entry.id}@${entry.version} from ${entry.repo} (sha256 + signature verified)`)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  return lock
}

/** The kernel's UI kit under a dist root (build.mjs --all writes it there); throws when it is missing. */
function readUiKit(dist, { UI_KIT_DIR, uiKitDescription }) {
  const file = path.join(dist, UI_KIT_DIR, 'kit.json')
  if (!existsSync(file)) throw new Error(`${file} is missing: run node scripts/module-build/build.mjs --all first`)
  return uiKitDescription.parse(JSON.parse(readFileSync(file, 'utf8')))
}

/** distribute: copies fetched bundles into the dist root and pins each id's version in DISTRIBUTION.json.
 * A bundle that takes something this core's UI kit no longer has stops the release: the loader would refuse it. The contract is imported here, not at the
 * top: it needs zod, and release.sh runs validate + fetch on a checkout without node_modules. */
export async function distributeLocked({ from, dist, lock = readModulesLock() }) {
  const contract = await import('../contracts/official-module.ts')
  const file = path.join(dist, 'DISTRIBUTION.json')
  const distribution = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { modules: {} }
  for (const entry of lock) {
    const src = path.join(from, entry.id, entry.version)
    if (!existsSync(path.join(src, 'module.json'))) throw new Error(`${src}/module.json is missing: run modules-lock.mjs fetch first`)
    const { uiKit } = JSON.parse(readFileSync(path.join(src, 'module.json'), 'utf8'))
    const problem = uiKit ? contract.uiKitProblem(uiKit, readUiKit(dist, contract)) : null
    if (problem) throw new Error(`${entry.id}@${entry.version} ${problem}: release a new version from ${entry.repo} and update modules.lock.json`)
    if (distribution.modules[entry.id] && existsSync(path.join(dist, entry.id)))
      throw new Error(`${entry.id} was also built from source into ${dist}; a locked module must not be under modules/`)
    cpSync(src, path.join(dist, entry.id, entry.version), { recursive: true })
    distribution.modules[entry.id] = entry.version
  }
  distribution.modules = Object.fromEntries(Object.entries(distribution.modules).sort(([a], [b]) => a.localeCompare(b)))
  mkdirSync(dist, { recursive: true })
  writeFileSync(file, `${JSON.stringify(distribution, null, 2)}\n`)
}

/** Ids pinned in the lock that still have a source dir under modules/ (build.mjs --all refuses them). */
export function lockedWithSource(lock = readModulesLock(), repo = REPO) {
  return lock.filter((e) => existsSync(path.join(repo, 'modules', e.id, 'release.json'))).map((e) => e.id)
}

function flag(args, name) {
  const i = args.indexOf(name)
  if (i < 0 || !args[i + 1]) throw new Error(`${name} <dir> is required`)
  return path.resolve(args[i + 1])
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'validate') {
    const lock = readModulesLock()
    const both = lockedWithSource(lock)
    if (both.length) throw new Error(`modules.lock.json pins ${both.join(', ')}, which still have modules/<id>/release.json: remove one`)
    console.log(`✓ modules.lock.json: ${lock.length} module(s) pinned`)
  } else if (cmd === 'fetch') fetchLocked({ out: flag(args, '--out') })
  else if (cmd === 'distribute') await distributeLocked({ from: flag(args, '--from'), dist: flag(args, '--dist') })
  else {
    console.error('usage: modules-lock.mjs validate | fetch --out <dir> | distribute --from <dir> --dist <dist root>')
    process.exit(2)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main()
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
