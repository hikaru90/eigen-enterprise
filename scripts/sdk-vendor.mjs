#!/usr/bin/env node
// Copies the SDK (contracts/sdk/, every file and subfolder except the core's own *.spec.ts) into a
// module's vendor/eigen-sdk/ (plan/phase-module-repos.md D2), replacing what was there, and writes
//   vendor/eigen-sdk/.sdk-version   the coreApi version it came from (contracts/core-api.lock.json)
//   vendor/eigen-sdk/.sdk-commit    the core commit it came from (a module repo's release builds against it)
//   node scripts/sdk-vendor.mjs <module dir>
// Fails loudly on a missing source or target, on a target that is not a module (no release.json or
// module.yaml), and on uncommitted changes under contracts/sdk/ (the commit would not describe the copy).
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..')
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const VENDOR_DIR = path.join('vendor', 'eigen-sdk')

const isDir = (p) => existsSync(p) && statSync(p).isDirectory()

/**
 * Replaces `<target>/vendor/eigen-sdk/` with the files of `source` (recursively, specs excluded) and
 * writes .sdk-version and .sdk-commit. Returns the vendored relative paths, sorted.
 */
export function vendorSdk({ source, target, coreApi, commit }) {
  if (!isDir(source)) throw new Error(`SDK source ${source} does not exist or is not a directory`)
  if (!readdirSync(source).length) throw new Error(`SDK source ${source} is empty`)
  if (!isDir(target)) throw new Error(`target ${target} does not exist or is not a directory`)
  if (!existsSync(path.join(target, 'release.json')) && !existsSync(path.join(target, 'module.yaml')))
    throw new Error(`target ${target} is not a module: it has neither release.json nor module.yaml`)
  if (!SEMVER.test(coreApi ?? '')) throw new Error(`coreApi must be MAJOR.MINOR.PATCH, got ${JSON.stringify(coreApi)}`)
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`commit must be a 40-hex commit, got ${JSON.stringify(commit)}`)
  const dest = path.join(target, VENDOR_DIR)
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  const files = []
  cpSync(source, dest, {
    recursive: true,
    filter: (src) => {
      if (isDir(src)) return true
      if (src.endsWith('.spec.ts')) return false
      files.push(path.relative(source, src).split(path.sep).join('/'))
      return true
    },
  })
  if (!files.length) throw new Error(`SDK source ${source} has no files besides specs`)
  writeFileSync(path.join(dest, '.sdk-version'), `${coreApi}\n`)
  writeFileSync(path.join(dest, '.sdk-commit'), `${commit}\n`)
  return files.sort()
}

/** The coreApi version recorded in the core's contract lock. */
export function coreApiVersion(repo = REPO) {
  const lock = JSON.parse(readFileSync(path.join(repo, 'contracts/core-api.lock.json'), 'utf8'))
  if (!SEMVER.test(lock.coreApi ?? '')) throw new Error(`contracts/core-api.lock.json has no valid coreApi (${JSON.stringify(lock.coreApi)})`)
  return lock.coreApi
}

function main() {
  const target = process.argv[2]
  if (!target || process.argv.length > 3) {
    console.error('usage: node scripts/sdk-vendor.mjs <module dir>')
    process.exit(2)
  }
  const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim()
  const dirty = git('status', '--porcelain', '--', 'contracts/sdk')
  if (dirty) throw new Error(`contracts/sdk/ has uncommitted changes; commit them first so .sdk-commit names the vendored code:\n${dirty}`)
  const files = vendorSdk({
    source: path.join(REPO, 'contracts/sdk'),
    target: path.resolve(target),
    coreApi: coreApiVersion(),
    commit: git('rev-parse', 'HEAD'),
  })
  console.log(`✓ vendored ${files.length} SDK files (coreApi ${coreApiVersion()}) into ${path.join(path.resolve(target), VENDOR_DIR)}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main()
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
