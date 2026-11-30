import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  RELEASE_BACKUP_PUBLIC_KEY_PEM,
  RELEASE_PUBLIC_KEY_PEM,
  sha256Hex,
  trustedManifest,
} from '../../../ee/src/release-key'

/**
 * A downloaded module release is trusted only when (plan/phase-module-releases.md §4):
 *   1. SHA256SUMS is signed (Ed25519) by the eigenEnterprise release key or its backup, the same
 *      keys and the same check as a core release (ee/src/release-key.ts, imported as is: it uses
 *      node:crypto only);
 *   2. the tarball's sha256 is the one SHA256SUMS lists for `<id>-<version>.tar.gz`;
 *   3. the tarball holds only directories and regular files with relative paths that stay inside
 *      the target (no absolute path, no `..`, no link, no device). Anything else refuses the whole
 *      release before a single byte is written.
 */

export const moduleTarballName = (id: string, version: string): string => `${id}-${version}.tar.gz`

/** The largest tarball (and unpacked size) a box accepts; bundles are a few MB. */
export const MAX_MODULE_RELEASE_BYTES = 200 * 1024 * 1024

export type ReleaseKeys = { current: string; backup: string }
export const RELEASE_KEYS: ReleaseKeys = {
  current: RELEASE_PUBLIC_KEY_PEM,
  backup: RELEASE_BACKUP_PUBLIC_KEY_PEM,
}

/** Throws a sentence unless `tarball` is the signed `<id>-<version>.tar.gz`. */
export function verifyModuleRelease(input: {
  id: string
  version: string
  sums: string
  signature: string
  tarball: Buffer
  keys?: ReleaseKeys
}): void {
  const keys = input.keys ?? RELEASE_KEYS
  const name = moduleTarballName(input.id, input.version)
  let manifest: ReturnType<typeof trustedManifest>
  try {
    manifest = trustedManifest(input.sums, input.signature, keys.current, keys.backup)
  } catch (err) {
    throw new Error(`module ${input.id} ${input.version} is refused: ${(err as Error).message}`, {
      cause: err,
    })
  }
  try {
    manifest.check(name, sha256Hex(input.tarball))
  } catch (err) {
    throw new Error(`module ${input.id} ${input.version} is refused: ${(err as Error).message}`, {
      cause: err,
    })
  }
}

type Entry = { path: string; dir: boolean; data: Buffer }

const field = (h: Buffer, start: number, len: number): string => {
  const raw = h.subarray(start, start + len)
  const end = raw.indexOf(0)
  return raw.subarray(0, end === -1 ? len : end).toString('utf8')
}

/** Every entry of a ustar archive, refusing anything that is not a safe relative file or directory. */
export function readModuleTarball(tarball: Buffer): Entry[] {
  let tar: Buffer
  try {
    tar = gunzipSync(tarball, { maxOutputLength: MAX_MODULE_RELEASE_BYTES })
  } catch (err) {
    throw new Error(
      `the module tarball is not a gzip archive within ${MAX_MODULE_RELEASE_BYTES} bytes: ${(err as Error).message}`,
      { cause: err },
    )
  }
  const entries: Entry[] = []
  const seen = new Set<string>()
  let off = 0
  for (;;) {
    if (off + 512 > tar.length)
      throw new Error('the module tarball ends without the end-of-archive blocks (truncated)')
    const h = tar.subarray(off, off + 512)
    if (h.every((b) => b === 0)) break
    let sum = 0
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!
    const want = parseInt(field(h, 148, 8).trim(), 8)
    if (sum !== want) throw new Error(`the module tarball has a corrupt header at byte ${off}`)
    const name = field(h, 0, 100)
    const prefix = field(h, 345, 155)
    const path = prefix ? `${prefix}/${name}` : name
    const type = String.fromCharCode(h[156]!)
    const size = parseInt(field(h, 124, 12).trim() || '0', 8)
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error(`the module tarball entry ${path} has no valid size`)
    if (type !== '0' && type !== '\0' && type !== '5')
      throw new Error(
        `the module tarball entry ${path} is a ${type === '1' || type === '2' ? 'link' : `type "${type}" entry`}; a module release holds only files and directories`,
      )
    const dir = type === '5'
    const clean = dir ? path.replace(/\/$/, '') : path
    if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.includes('\0'))
      throw new Error(`the module tarball entry "${path}" is not a relative path`)
    if (clean.split('/').some((s) => s === '' || s === '.' || s === '..'))
      throw new Error(`the module tarball entry "${path}" has an empty, "." or ".." segment`)
    if (seen.has(clean)) throw new Error(`the module tarball names ${clean} twice`)
    seen.add(clean)
    const start = off + 512
    if (start + size > tar.length) throw new Error(`the module tarball entry ${path} is cut off`)
    entries.push({
      path: clean,
      dir,
      data: dir ? Buffer.alloc(0) : tar.subarray(start, start + size),
    })
    off = start + Math.ceil(size / 512) * 512
  }
  return entries
}

/** Writes the checked entries under `dest` (which must not exist yet). */
export function extractModuleTarball(tarball: Buffer, dest: string): void {
  const entries = readModuleTarball(tarball)
  const root = resolve(dest)
  mkdirSync(root, { recursive: false })
  for (const e of entries) {
    const target = resolve(join(root, e.path))
    if (!target.startsWith(root + sep))
      throw new Error(`the module tarball entry ${e.path} lands outside ${root}`)
    if (e.dir) mkdirSync(target, { recursive: true, mode: 0o755 })
    else {
      mkdirSync(resolve(target, '..'), { recursive: true, mode: 0o755 })
      writeFileSync(target, e.data, { mode: 0o644, flag: 'wx' })
    }
  }
}
