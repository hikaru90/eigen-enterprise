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
      { id: 'brand', version: '1.7.2', repo: 'hikaru90/ee-mod-brand', sha256: 'd2045914127f44dc16a265d5fe7feb1d553bbe76b7e578213d46477d1d486f20' },
      { id: 'calendar', version: '1.12.1', repo: 'hikaru90/ee-mod-calendar', sha256: 'e8d592a687c127325bff83596aa84884ff30ddaf5929dd9ecd6c6eb85e654dc6' },
      { id: 'calls', version: '1.14.1', repo: 'hikaru90/ee-mod-calls', sha256: '22262256d4b3c2447af8c44e278ba57f5387c0126133c8c208c89c90f8c073c3' },
      { id: 'connect-hub', version: '1.1.1', repo: 'hikaru90/ee-mod-connect-hub', sha256: 'eaf6a3e57a1cbe77beec9caee40c6d47c59504b955f806279d32cc4d04c42858' },
      { id: 'contacts', version: '1.5.1', repo: 'hikaru90/ee-mod-contacts', sha256: '987e40f3fef8c6004d31e17158920946f3748b9d9c2aa42f5931d2a02a3b507c' },
      { id: 'contribute', version: '1.5.1', repo: 'hikaru90/ee-mod-contribute', sha256: 'b6e7da8cde5238fa04c3366f10df1e57b98fadf662aeda7c8a23fee58027f4d1' },
      { id: 'contribute-hub', version: '1.1.1', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '2f60fa1eff451ed65757c0cd8586a2031f17b31bc2a321d63be29f2e6cc045d8' },
      { id: 'coworkers', version: '1.5.1', repo: 'hikaru90/ee-mod-coworkers', sha256: 'd62c61bb255ccf02ca7406e2c4c9062d5f80a3ebfc6d7f1ecfac7813557e07c3' },
      { id: 'crm', version: '0.4.1', repo: 'hikaru90/ee-mod-crm', sha256: 'dda0561d6c93ef1c8b11f7bc032439b2d5d35e92ab90eff32adbbc8c50ce3de9' },
      { id: 'demo', version: '1.4.1', repo: 'hikaru90/ee-mod-demo', sha256: '60f8de41f3a9d7609812400334f443a9efea3ac9286357cfab72de12f32f7782' },
      { id: 'domains', version: '1.4.1', repo: 'hikaru90/ee-mod-domains', sha256: '3e3dea2a8cb5e89ca076f59ee4bd39772f65cc9d9b785c89133ab1c152fcfe7f' },
      { id: 'drive', version: '1.7.1', repo: 'hikaru90/ee-mod-drive', sha256: '079f4e6904b3f238e673f2f6bbd200f9bb19daa7e81ec8429ee13d2d909679c5' },
      { id: 'messages', version: '1.5.1', repo: 'hikaru90/ee-mod-messages', sha256: '67b7e6c8b6d969615edc7df13374faa80392c994b568c2710d9fd40586d63338' },
      { id: 'module-hub', version: '1.1.1', repo: 'hikaru90/ee-mod-module-hub', sha256: '6b7ecda78db730b936f54713a468371c564b7405b0e77a36fda562f90be358da' },
      { id: 'recap', version: '1.5.1', repo: 'hikaru90/ee-mod-recap', sha256: '8bbddc67793e35520ff0f899c58547083ea073b8e916b84c5db9830ea2620a25' },
      { id: 'repos', version: '1.2.1', repo: 'hikaru90/ee-mod-repos', sha256: '4104b955b953068b96132bb83d46f3bc57576f357b2190e2f0e87791175584be' },
      { id: 'search-console', version: '0.11.1', repo: 'hikaru90/ee-mod-search-console', sha256: 'cc62daf0f46a7624911f0b59ccc3cad539b2777a64151fc5cff1754d00ec4cfb' },
      { id: 'support', version: '0.4.1', repo: 'hikaru90/ee-mod-support', sha256: 'ba24150ac400f53a3680c8595de0f263736ec97f3d42225f79422ce03dfaa633' },
      { id: 'trace-hub', version: '1.1.1', repo: 'hikaru90/ee-mod-trace-hub', sha256: '6563e008ad78ba110ecb0ef3872a228053741d786520ca1d4e4bdafe40c34fdb' },
      { id: 'traces', version: '2.1.1', repo: 'hikaru90/ee-mod-traces', sha256: '4d32af551f8d737d542edcd02f78242fc347d9484be7276c0430721e89563309' },
      { id: 'website', version: '1.3.1', repo: 'hikaru90/ee-mod-website', sha256: '2e5b2f0c450f7141350f54dbc28155b8183cba2fed916ce82f20b24f775dcc77' },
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
