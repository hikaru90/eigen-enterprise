import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReleaseSource } from '$lib/server/ee/client'
import { officialModuleVersion } from '../../../contracts/official-module'
import { MAX_MODULE_RELEASE_BYTES, moduleTarballName } from './verify'

/**
 * Where a box finds a module release: the same source its core upgrades from (ee's
 * settings.releaseSource, read through GET /v1/upgrade). One release = three files,
 * SHA256SUMS, SHA256SUMS.sig and <id>-<version>.tar.gz (scripts/module-release.sh), at:
 *
 *   github  https://github.com/<repo>/releases/download/mod%2F<id>%2Fv<version>/<file>
 *           (the GitHub release of tag mod/<id>/v<version>, .github/workflows/module-release.yml)
 *   dir     <path>/mod/<id>/v<version>/<file>
 *   url     <base>/mod/<id>/v<version>/<file>
 *
 * dir and url hold the files of dist/module-release/ copied under mod/<id>/v<version>/.
 *
 * A module extracted into its own repo (modules.lock.json, module-repos.ts) releases there instead,
 * with the same three files and the same signature, on its own tag v<version>:
 *
 *   module-repo  https://github.com/<owner>/ee-mod-<id>/releases/download/v<version>/<file>
 *
 * Which of the two a module uses is decided by the lock, never by trying one after the other.
 */

/** Where one module's releases are: the box's release source, or the module's own repo (the lock's `repo`). */
export type ModuleReleaseSource = ReleaseSource | { kind: 'module-repo'; repo: string }

export type FetchLike = (url: string) => Promise<Response>

export const MODULE_RELEASE_FILES = (id: string, version: string) =>
  ['SHA256SUMS', 'SHA256SUMS.sig', moduleTarballName(id, version)] as const

export function describeSource(s: ModuleReleaseSource): string {
  if (s.kind === 'github' || s.kind === 'module-repo') return `github.com/${s.repo}`
  return s.kind === 'dir' ? s.path : s.base
}

/** Where the files of module `id` `version` are, by source kind. */
export function moduleReleaseBase(s: ModuleReleaseSource, id: string, version: string): string {
  if (s.kind === 'module-repo')
    return `https://github.com/${s.repo}/releases/download/${encodeURIComponent(`v${version}`)}`
  if (s.kind === 'github')
    return `https://github.com/${s.repo}/releases/download/${encodeURIComponent(`mod/${id}/v${version}`)}`
  if (s.kind === 'dir') return join(s.path, 'mod', id, `v${version}`)
  return `${s.base}/mod/${id}/v${version}`
}

async function readOne(
  s: ModuleReleaseSource,
  base: string,
  file: string,
  fetchFn: FetchLike,
  what: string,
): Promise<Buffer> {
  if (s.kind === 'dir') {
    const p = join(base, file)
    if (!existsSync(p))
      throw new Error(`${what} is not released at ${describeSource(s)}: ${p} does not exist`)
    return readFile(p)
  }
  const url = `${base}/${file}`
  let res: Response
  try {
    res = await fetchFn(url)
  } catch (err) {
    throw new Error(`could not download ${url} for ${what}: ${(err as Error).message}`, {
      cause: err,
    })
  }
  if (res.status === 404)
    throw new Error(`${what} is not released at ${describeSource(s)}: ${url} answered 404`)
  if (!res.ok)
    throw new Error(`could not download ${url} for ${what}: the server answered ${res.status}`)
  const len = Number(res.headers.get('content-length') ?? '0')
  if (len > MAX_MODULE_RELEASE_BYTES)
    throw new Error(
      `${url} is ${len} bytes, more than a module release may be (${MAX_MODULE_RELEASE_BYTES})`,
    )
  const body = Buffer.from(await res.arrayBuffer())
  if (body.length > MAX_MODULE_RELEASE_BYTES)
    throw new Error(
      `${url} is more than a module release may be (${MAX_MODULE_RELEASE_BYTES} bytes)`,
    )
  return body
}

/** The three files of one module release, unverified (verify.ts checks them). */
export async function downloadModuleRelease(input: {
  source: ModuleReleaseSource
  id: string
  version: string
  fetch?: FetchLike
}): Promise<{ sums: string; signature: string; tarball: Buffer }> {
  const { source, id, version } = input
  const fetchFn = input.fetch ?? ((url: string) => fetch(url, { redirect: 'follow' }))
  const base = moduleReleaseBase(source, id, version)
  const what = `module ${id} ${version}`
  const [sums, sig, tarball] = MODULE_RELEASE_FILES(id, version)
  return {
    sums: (await readOne(source, base, sums, fetchFn, what)).toString('utf8'),
    signature: (await readOne(source, base, sig, fetchFn, what)).toString('utf8'),
    tarball: await readOne(source, base, tarball, fetchFn, what),
  }
}

const bySemver = (a: string, b: string): number => {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/**
 * The versions of module `id` released at the source, oldest first. github: the repo's releases
 * tagged mod/<id>/v<version>, via the public GitHub API (unauthenticated: 60 requests an hour per
 * server address); module-repo: the module repo's releases tagged v<version>, the same way; dir: the
 * v<version> folders under <path>/mod/<id>/; url: a plain URL cannot be listed, which says so.
 */
export async function listModuleReleaseVersions(input: {
  source: ModuleReleaseSource
  id: string
  fetch?: FetchLike
}): Promise<string[]> {
  const { source, id } = input
  const fetchFn =
    input.fetch ??
    ((url: string) => fetch(url, { headers: { accept: 'application/vnd.github+json' } }))
  const tag =
    source.kind === 'module-repo'
      ? /^v(\d+\.\d+\.\d+)$/
      : new RegExp(`^mod/${id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}/v(\\d+\\.\\d+\\.\\d+)$`)
  if (source.kind === 'url')
    throw new Error(
      `the release source ${source.base} is a plain URL, which cannot list its module releases; install a version you know with kernel.module_release_install`,
    )
  if (source.kind === 'dir') {
    const dir = join(source.path, 'mod', id)
    if (!existsSync(dir)) return []
    return (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && /^v\d+\.\d+\.\d+$/.test(e.name))
      .map((e) => e.name.slice(1))
      .filter((v) => officialModuleVersion.safeParse(v).success)
      .sort(bySemver)
  }
  const versions = new Set<string>()
  for (let page = 1; page <= 10; page++) {
    const url = `https://api.github.com/repos/${source.repo}/releases?per_page=100&page=${page}`
    let res: Response
    try {
      res = await fetchFn(url)
    } catch (err) {
      throw new Error(
        `could not list the releases of github.com/${source.repo}: ${(err as Error).message}`,
        { cause: err },
      )
    }
    if (!res.ok)
      throw new Error(
        `could not list the releases of github.com/${source.repo}: ${url} answered ${res.status}`,
      )
    const rows = (await res.json()) as { tag_name?: unknown; draft?: unknown }[]
    if (!Array.isArray(rows)) throw new Error(`${url} did not answer a list of releases`)
    for (const r of rows) {
      const m = typeof r.tag_name === 'string' && r.draft !== true ? tag.exec(r.tag_name) : null
      if (m) versions.add(m[1]!)
    }
    if (rows.length < 100) break
  }
  return [...versions].sort(bySemver)
}
