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
      { id: 'brand', version: '1.7.3', repo: 'hikaru90/ee-mod-brand', sha256: '08556604c4f87cf1136374679dfc9ba901698bf06259686bab8081e5603634fd' },
      { id: 'calendar', version: '1.12.2', repo: 'hikaru90/ee-mod-calendar', sha256: '1247c9171dfbf385d7e3f6ffedba4d508ab7abc862c3af74bc09f9dd61475538' },
      { id: 'calls', version: '1.14.2', repo: 'hikaru90/ee-mod-calls', sha256: '8ee91c292633d5fea0454e86830a1f05a1203d7112f6b86b2a42335c06ce6106' },
      { id: 'connect-hub', version: '1.1.2', repo: 'hikaru90/ee-mod-connect-hub', sha256: 'af09ac031c5a9abf7986877cdcb27b60ea41e3e38236a882ea6bf384474d826b' },
      { id: 'contacts', version: '1.5.2', repo: 'hikaru90/ee-mod-contacts', sha256: '41ed3e06ebfd34f3c6c38bb44f96698fb168388d9dcabcc45de8de2ef3428c12' },
      { id: 'contribute', version: '1.5.2', repo: 'hikaru90/ee-mod-contribute', sha256: '2b73ed77046b107c6f727503d6eec97b24b04df51f501968a9d42330e6bf54c6' },
      { id: 'contribute-hub', version: '1.1.2', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '06cd00bc62c8afa379642778538b820aaf98bf5580b312bd532405b3bc83fcac' },
      { id: 'coworkers', version: '1.5.2', repo: 'hikaru90/ee-mod-coworkers', sha256: '8cef11db3e13642821028b0d0acc0589ff48f3b0a391bf0daa774d66084310fe' },
      { id: 'crm', version: '0.4.2', repo: 'hikaru90/ee-mod-crm', sha256: 'a91544983b033da5cb40c50c06ed9e67b3f7678048edb23d2f74678f6007c39a' },
      { id: 'demo', version: '1.4.2', repo: 'hikaru90/ee-mod-demo', sha256: '89153856feb9b9a5cdd9c4cf04ceba5f179df6facf2a65ae48313e779ab251a4' },
      { id: 'domains', version: '1.4.2', repo: 'hikaru90/ee-mod-domains', sha256: '4c2203b6bdb138ea239cc891f046691c5b3e6e678cbc285c46784fe74a9ffb0c' },
      { id: 'drive', version: '1.7.2', repo: 'hikaru90/ee-mod-drive', sha256: '4126ba564df74cf7b459ff1a4715c010f15fbaa238aba06b778a85337c25daa7' },
      { id: 'messages', version: '1.5.2', repo: 'hikaru90/ee-mod-messages', sha256: 'c4eb0161912a1524fa1ec224cfee8b910d073479e6166f93544a63cdd936be30' },
      { id: 'module-hub', version: '1.1.2', repo: 'hikaru90/ee-mod-module-hub', sha256: 'ae899bf7be5b4d3dd9eeb05941775c77d3bb3c6a4a41a06e2dff776943c38aa9' },
      { id: 'recap', version: '1.5.2', repo: 'hikaru90/ee-mod-recap', sha256: '8f86575a9d55378f1348199cdd409712f3cb2de42903abb1858ad3d32a298180' },
      { id: 'repos', version: '1.2.2', repo: 'hikaru90/ee-mod-repos', sha256: '0b7846de7ae9b93fce5766d7279d31fd445ae3e8b5e573a58e4e2413f8c890b3' },
      { id: 'search-console', version: '0.11.2', repo: 'hikaru90/ee-mod-search-console', sha256: '2d6543a253e56814240bc525c0d1fbb306d34d7574f9fb31d87f66351cf73cbc' },
      { id: 'support', version: '0.4.2', repo: 'hikaru90/ee-mod-support', sha256: '4359704b9f8a8c7b22b8649712599c457578552f6a89d3329be3174f53e6e3f1' },
      { id: 'trace-hub', version: '1.1.2', repo: 'hikaru90/ee-mod-trace-hub', sha256: '5fc914cf80a3edfdea3f2382e0f1757c94a091500b97ccd035ff304d862168ae' },
      { id: 'traces', version: '2.1.2', repo: 'hikaru90/ee-mod-traces', sha256: '9300af2cc937873fc88b19dfb7352e9f368518b2ca91a2cc2556f14db19cc9f7' },
      { id: 'website', version: '1.3.2', repo: 'hikaru90/ee-mod-website', sha256: 'ed9bcd06c876b5ed2ba2bcea21ba5fc327e3bcc5f53a6bb182072b3abf5dbaf2' },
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
