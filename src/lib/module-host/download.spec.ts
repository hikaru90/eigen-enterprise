import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  downloadModuleRelease,
  listModuleReleaseVersions,
  moduleReleaseBase,
  type FetchLike,
} from './download'

const scratch = mkdtempSync(join(tmpdir(), 'module-download-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const BASE = 'https://github.com/o/r/releases/download/mod%2Frelfix%2Fv0.2.0'
const served = (files: Record<string, string | Buffer>): FetchLike & { urls: string[] } => {
  const urls: string[] = []
  const f = async (url: string) => {
    urls.push(url)
    const body = files[url]
    return body === undefined ? new Response('no', { status: 404 }) : new Response(body)
  }
  return Object.assign(f, { urls })
}

describe('downloadModuleRelease', () => {
  it('fetches SHA256SUMS, its signature and the tarball from the GitHub release of mod/<id>/v<version>', async () => {
    const fetch = served({
      [`${BASE}/SHA256SUMS`]: 'sums',
      [`${BASE}/SHA256SUMS.sig`]: 'sig',
      [`${BASE}/relfix-0.2.0.tar.gz`]: Buffer.from([1, 2]),
    })
    const got = await downloadModuleRelease({
      source: { kind: 'github', repo: 'o/r' },
      id: 'relfix',
      version: '0.2.0',
      fetch,
    })
    expect(got).toEqual({ sums: 'sums', signature: 'sig', tarball: Buffer.from([1, 2]) })
    expect(fetch.urls).toEqual([
      `${BASE}/SHA256SUMS`,
      `${BASE}/SHA256SUMS.sig`,
      `${BASE}/relfix-0.2.0.tar.gz`,
    ])
  })

  it('reads <path>/mod/<id>/v<version>/ for a dir source and <base>/mod/<id>/v<version>/ for a url source', async () => {
    const dir = join(scratch, 'mod', 'relfix', 'v0.2.0')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SHA256SUMS'), 'sums')
    writeFileSync(join(dir, 'SHA256SUMS.sig'), 'sig')
    writeFileSync(join(dir, 'relfix-0.2.0.tar.gz'), 'tgz')
    expect(
      await downloadModuleRelease({
        source: { kind: 'dir', path: scratch },
        id: 'relfix',
        version: '0.2.0',
      }),
    ).toEqual({
      sums: 'sums',
      signature: 'sig',
      tarball: Buffer.from('tgz'),
    })
    expect(
      moduleReleaseBase({ kind: 'url', base: 'https://rel.example/x' }, 'relfix', '0.2.0'),
    ).toBe('https://rel.example/x/mod/relfix/v0.2.0')
  })

  it('says a version is not released when the source answers 404, and names the URL on a network error', async () => {
    await expect(
      downloadModuleRelease({
        source: { kind: 'github', repo: 'o/r' },
        id: 'relfix',
        version: '0.2.0',
        fetch: served({}),
      }),
    ).rejects.toThrow(
      `module relfix 0.2.0 is not released at github.com/o/r: ${BASE}/SHA256SUMS answered 404`,
    )
    const down: FetchLike = async () => {
      throw new Error('getaddrinfo ENOTFOUND github.com')
    }
    await expect(
      downloadModuleRelease({
        source: { kind: 'github', repo: 'o/r' },
        id: 'relfix',
        version: '0.2.0',
        fetch: down,
      }),
    ).rejects.toThrow(
      `could not download ${BASE}/SHA256SUMS for module relfix 0.2.0: getaddrinfo ENOTFOUND github.com`,
    )
    await expect(
      downloadModuleRelease({
        source: { kind: 'dir', path: join(scratch, 'none') },
        id: 'relfix',
        version: '0.2.0',
      }),
    ).rejects.toThrow(/module relfix 0\.2\.0 is not released at .*none: .* does not exist/)
  })
})

describe('a module extracted into its own repo (modules.lock.json repo)', () => {
  const REPO_BASE = 'https://github.com/o/ee-mod-relfix/releases/download/v0.2.0'
  it('downloads the three files from the module repo release v<version>', async () => {
    const fetch = served({
      [`${REPO_BASE}/SHA256SUMS`]: 'sums',
      [`${REPO_BASE}/SHA256SUMS.sig`]: 'sig',
      [`${REPO_BASE}/relfix-0.2.0.tar.gz`]: Buffer.from([3]),
    })
    const source = { kind: 'module-repo', repo: 'o/ee-mod-relfix' } as const
    expect(moduleReleaseBase(source, 'relfix', '0.2.0')).toBe(REPO_BASE)
    expect(await downloadModuleRelease({ source, id: 'relfix', version: '0.2.0', fetch })).toEqual({
      sums: 'sums',
      signature: 'sig',
      tarball: Buffer.from([3]),
    })
  })
  it('lists the module repo v<version> releases only, oldest first, skipping drafts', async () => {
    const fetch = served({
      'https://api.github.com/repos/o/ee-mod-relfix/releases?per_page=100&page=1': JSON.stringify([
        { tag_name: 'v0.10.0' },
        { tag_name: 'v0.2.0' },
        { tag_name: 'v0.3.0', draft: true },
        { tag_name: 'mod/relfix/v9.0.0' },
      ]),
    })
    expect(
      await listModuleReleaseVersions({ source: { kind: 'module-repo', repo: 'o/ee-mod-relfix' }, id: 'relfix', fetch }),
    ).toEqual(['0.2.0', '0.10.0'])
  })
})

describe('listModuleReleaseVersions', () => {
  it('lists the mod/<id>/v* GitHub releases of that module only, oldest first, skipping drafts', async () => {
    const fetch = served({
      'https://api.github.com/repos/o/r/releases?per_page=100&page=1': JSON.stringify([
        { tag_name: 'v0.5.49' },
        { tag_name: 'mod/relfix/v0.10.0' },
        { tag_name: 'mod/relfix/v0.2.0' },
        { tag_name: 'mod/relfix/v0.3.0', draft: true },
        { tag_name: 'mod/relfix-other/v9.0.0' },
      ]),
    })
    expect(
      await listModuleReleaseVersions({
        source: { kind: 'github', repo: 'o/r' },
        id: 'relfix',
        fetch,
      }),
    ).toEqual(['0.2.0', '0.10.0'])
  })

  it('lists the v<version> folders of a dir source; a url source says it cannot be listed', async () => {
    mkdirSync(join(scratch, 'mod', 'relfix', 'v0.1.0'), { recursive: true })
    expect(
      await listModuleReleaseVersions({ source: { kind: 'dir', path: scratch }, id: 'relfix' }),
    ).toEqual(['0.1.0', '0.2.0'])
    await expect(
      listModuleReleaseVersions({
        source: { kind: 'url', base: 'https://rel.example' },
        id: 'relfix',
      }),
    ).rejects.toThrow(/plain URL, which cannot list its module releases/)
  })

  it('fails loud when GitHub refuses the listing', async () => {
    await expect(
      listModuleReleaseVersions({
        source: { kind: 'github', repo: 'o/r' },
        id: 'relfix',
        fetch: served({}),
      }),
    ).rejects.toThrow(/could not list the releases of github\.com\/o\/r: .* answered 404/)
  })
})
