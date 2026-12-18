import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { trustedManifest } from '../ee/src/release-key'
import {
  checkArchivePaths,
  checkModuleJson,
  distributeLocked,
  readModulesLock,
  validateLock,
  verifyLocked,
} from './modules-lock.mjs'

const SHA = 'b'.repeat(64)
const good = { recap: { version: '1.2.0', repo: 'hikaru90/ee-mod-recap', sha256: SHA } }
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

describe('validateLock', () => {
  it('accepts the shipped lock: all 21 official modules, each from its own repo (plan/phase-module-repos.md §4)', () => {
    expect(readModulesLock()).toEqual([
      { id: 'brand', version: '1.5.1', repo: 'hikaru90/ee-mod-brand', sha256: 'e58dc78ede4d92eacf6aa287d62eaf7fe4bd9995c251450a454344d50557707f' },
      { id: 'calendar', version: '1.10.1', repo: 'hikaru90/ee-mod-calendar', sha256: '1eade42882afc64d44a6b0f59d10afa8c1256e0cda145a42a4e394cc8a0d461c' },
      { id: 'calls', version: '1.11.0', repo: 'hikaru90/ee-mod-calls', sha256: 'bf2ecb30cea6127330b5b10793c880ff9ed1000e96786d362b5ad2778b8a9a35' },
      { id: 'connect-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-connect-hub', sha256: 'c97a453c7422e67930c2e9d5ad90510e08658d171db5053ae43e8605979f361d' },
      { id: 'contacts', version: '1.3.0', repo: 'hikaru90/ee-mod-contacts', sha256: '6405da09abf4e9421a9206bbea7090667c9d81e447fc3e37649ec94f035c00c8' },
      { id: 'contribute', version: '1.3.0', repo: 'hikaru90/ee-mod-contribute', sha256: '406d82a5930cbb9e5dc3ab86df97bd914b1e912ddbffa64f5bdfee6ed8230815' },
      { id: 'contribute-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '8786429e3a5cc598f22d9f06efc501685a31fc4e01804b82f9de8649a362a226' },
      { id: 'coworkers', version: '1.4.0', repo: 'hikaru90/ee-mod-coworkers', sha256: '152c6005fe1a3f0f48c28228a9519cac39cb637a4571e87f3e82b5517e6a8204' },
      { id: 'crm', version: '0.3.0', repo: 'hikaru90/ee-mod-crm', sha256: '36e7ee97a5f096a17bc5c81a5e3d8fcd37a8c116b67f8345e55d3cbabb581b49' },
      { id: 'demo', version: '1.3.0', repo: 'hikaru90/ee-mod-demo', sha256: '50c6be1655ccadd4e6bbb785266884100abf7065dfffe47f542036b9d2af53ba' },
      { id: 'domains', version: '1.3.0', repo: 'hikaru90/ee-mod-domains', sha256: 'f114207227695622d73c99fd82589c42fee6f895d4b5a2d0ca653f98e96ecb8b' },
      { id: 'drive', version: '1.5.0', repo: 'hikaru90/ee-mod-drive', sha256: '5c2c126ae4f0f7e4a66404e2d46ab25aed9c39c6ef931e81b50694c9e400a9ac' },
      { id: 'messages', version: '1.3.0', repo: 'hikaru90/ee-mod-messages', sha256: '1a4441e89f2172556621c662201c090c3edb0d73c26fd51ac29ebd2e8048ae79' },
      { id: 'module-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-module-hub', sha256: '049f05a7eab1efe4b63d2e8188c73d1d41510687a3748b0335abaa5af5978c1f' },
      { id: 'recap', version: '1.4.0', repo: 'hikaru90/ee-mod-recap', sha256: 'e957a2e61ee45f26bc98be7e1fda413bf913d101e57bf13b08a87a5f92dfdfd2' },
      { id: 'repos', version: '1.1.0', repo: 'hikaru90/ee-mod-repos', sha256: 'e30b358adc8af2e1802143888d51228ab3636a20c96bd44da4150b011c421523' },
      { id: 'search-console', version: '0.9.0', repo: 'hikaru90/ee-mod-search-console', sha256: 'c10fdab3f581a74734e4d521954a3e7e70d84cf6f8fe34353d10621992414926' },
      { id: 'support', version: '0.2.1', repo: 'hikaru90/ee-mod-support', sha256: 'ccdcf5d5ad7b55e81f0b1eda3f8652f2cf7aafa305bf60212b398819dd7f51ec' },
      { id: 'trace-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-trace-hub', sha256: '1a6ffedd4ce9d9315dc0573627d439a54a33eaf65b067289b23ca3390f71c6cd' },
      { id: 'traces', version: '2.0.2', repo: 'hikaru90/ee-mod-traces', sha256: '444d5a1dd8722459e1f3ac7026c90c7a8353eaeed3ca64f3aacd6cbf62e4e1e7' },
      { id: 'website', version: '1.2.1', repo: 'hikaru90/ee-mod-website', sha256: '7487b1c4fa37ad27ed586c3ccdef14d4751a048e25ce296eb6d047a20949724d' },
    ])
  })

  it('accepts a well-formed entry', () => {
    expect(validateLock(good)).toEqual([{ id: 'recap', ...good.recap }])
  })

  it.each([
    ['not an object', []],
    ['null', null],
  ])('refuses a lock that is %s', (_, lock) => {
    expect(() => validateLock(lock)).toThrow(/must be a JSON object/)
  })

  it('refuses a bad id', () => {
    expect(() => validateLock({ Recap: { ...good.recap, repo: 'hikaru90/ee-mod-Recap' } })).toThrow(/id must match/)
  })

  it('refuses missing and extra keys', () => {
    expect(() => validateLock({ recap: { version: '1.2.0', repo: 'hikaru90/ee-mod-recap' } })).toThrow(/exactly version, repo, sha256/)
    expect(() => validateLock({ recap: { ...good.recap, url: 'x' } })).toThrow(/exactly version, repo, sha256/)
  })

  it('refuses a non-semver version, a bad sha256 and a repo not named ee-mod-<id>', () => {
    expect(() => validateLock({ recap: { ...good.recap, version: '^1.2.0' } })).toThrow(/version must be/)
    expect(() => validateLock({ recap: { ...good.recap, sha256: SHA.toUpperCase() } })).toThrow(/sha256 must be/)
    expect(() => validateLock({ recap: { ...good.recap, repo: 'hikaru90/ee-mod-other' } })).toThrow(/repo must be <owner>\/ee-mod-recap/)
    expect(() => validateLock({ recap: { ...good.recap, repo: 'ee-mod-recap' } })).toThrow(/repo must be/)
    expect(() => validateLock({ recap: { ...good.recap, repo: 'a/b/ee-mod-recap' } })).toThrow(/repo must be/)
  })

  it('names every problem at once', () => {
    let message = ''
    try {
      validateLock({ recap: { version: 'x', repo: 'y', sha256: 'z' } })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message.split('\n')).toHaveLength(3)
  })
})

describe('verifyLocked', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const manifest = (sums: string, sig: string) => trustedManifest(sums, sig, pem, 'PLACEHOLDER: no backup release key yet (run scripts/release-key.sh --backup)')
  const tarball = Buffer.from('bundle bytes')
  const entry = { id: 'recap', version: '1.2.0', repo: 'hikaru90/ee-mod-recap', sha256: sha256(tarball) }
  const sums = `${sha256(tarball)}  recap-1.2.0.tar.gz\n`
  const signature = sign(null, Buffer.from(sums), privateKey).toString('base64')

  it('accepts the pinned, signed tarball', () => {
    expect(() => verifyLocked(entry, { tarball, sums, signature }, manifest)).not.toThrow()
  })

  it('refuses a tarball whose sha256 is not the pinned one', () => {
    expect(() => verifyLocked({ ...entry, sha256: SHA }, { tarball, sums, signature }, manifest)).toThrow(/is not the .* modules.lock.json pins/)
  })

  it('refuses an unsigned or wrongly signed SHA256SUMS', () => {
    const other = generateKeyPairSync('ed25519').privateKey
    const bad = sign(null, Buffer.from(sums), other).toString('base64')
    expect(() => verifyLocked(entry, { tarball, sums, signature: bad }, manifest)).toThrow(/not signed by the release key/)
  })

  it('refuses a signed SHA256SUMS that does not list the tarball', () => {
    const otherSums = `${sha256(tarball)}  other-1.0.0.tar.gz\n`
    const sig = sign(null, Buffer.from(otherSums), privateKey).toString('base64')
    expect(() => verifyLocked(entry, { tarball, sums: otherSums, signature: sig }, manifest)).toThrow(/does not list recap-1.2.0.tar.gz/)
  })
})

describe('checkArchivePaths', () => {
  it('accepts relative paths', () => {
    expect(() => checkArchivePaths(['module.json', 'client/', 'client/a.js', './x', ''])).not.toThrow()
  })
  it('refuses absolute and parent paths', () => {
    expect(() => checkArchivePaths(['/etc/passwd'])).toThrow(/outside its target/)
    expect(() => checkArchivePaths(['client/../../x'])).toThrow(/outside its target/)
  })
})

describe('checkModuleJson', () => {
  const entry = { id: 'recap', version: '1.2.0', repo: 'hikaru90/ee-mod-recap', sha256: SHA }
  it('accepts the pinned id, version and this core host surface', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', hostSurface: 'h' }, 'h')).not.toThrow()
  })
  it('refuses another id or version', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.1.0', hostSurface: 'h' }, 'h')).toThrow(/not the recap@1.2.0/)
  })
  it('refuses a bundle built against another host surface', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', hostSurface: 'old' }, 'new')).toThrow(/the loader would refuse it/)
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', usesHostSurface: true, hostSurface: 'old' }, 'new')).toThrow(/the loader would refuse it/)
  })
  it('accepts a bundle on the SDK only whatever this core host surface is', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', usesHostSurface: false }, 'new')).not.toThrow()
  })

  it('takes a bundle built against an earlier surface this core still offers in full, and nothing else', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', hostSurface: 'old' }, ['new', 'old'])).not.toThrow()
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', hostSurface: 'older' }, ['new', 'old'])).toThrow(/still offers old/)
  })
  it('refuses an inconsistent module.json', () => {
    expect(() => checkModuleJson(entry, { id: 'recap', version: '1.2.0', usesHostSurface: false, hostSurface: 'h' }, 'h')).toThrow(/inconsistent/)
  })
})

describe('distributeLocked', () => {
  let tmp: string
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), 'modules-lock-'))
  })
  afterEach(() => rmSync(tmp, { recursive: true, force: true }))

  it('copies fetched bundles and pins their versions beside source-built ones', () => {
    const from = path.join(tmp, 'fetched')
    const dist = path.join(tmp, 'dist')
    mkdirSync(path.join(from, 'recap/1.2.0'), { recursive: true })
    writeFileSync(path.join(from, 'recap/1.2.0/module.json'), '{}')
    mkdirSync(dist)
    writeFileSync(path.join(dist, 'DISTRIBUTION.json'), JSON.stringify({ modules: { website: '2.0.0' } }))
    distributeLocked({ from, dist, lock: [{ id: 'recap', ...good.recap }] })
    expect(existsSync(path.join(dist, 'recap/1.2.0/module.json'))).toBe(true)
    expect(JSON.parse(readFileSync(path.join(dist, 'DISTRIBUTION.json'), 'utf8'))).toEqual({ modules: { recap: '1.2.0', website: '2.0.0' } })
  })

  it('fails loudly when a locked module was not fetched', () => {
    expect(() => distributeLocked({ from: path.join(tmp, 'none'), dist: path.join(tmp, 'dist'), lock: [{ id: 'recap', ...good.recap }] })).toThrow(/run modules-lock.mjs fetch first/)
  })

  it('leaves the distribution untouched for an empty lock', () => {
    const dist = path.join(tmp, 'dist')
    mkdirSync(dist)
    writeFileSync(path.join(dist, 'DISTRIBUTION.json'), JSON.stringify({ modules: { website: '2.0.0' } }))
    distributeLocked({ from: path.join(tmp, 'none'), dist, lock: [] })
    expect(JSON.parse(readFileSync(path.join(dist, 'DISTRIBUTION.json'), 'utf8'))).toEqual({ modules: { website: '2.0.0' } })
  })
})
