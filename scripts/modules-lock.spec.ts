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
      { id: 'brand', version: '1.2.0', repo: 'hikaru90/ee-mod-brand', sha256: 'c3b598611f136886eb4129d2cee70b42210a1c0b514e5db95ec6d06c58167073' },
      { id: 'calendar', version: '1.8.0', repo: 'hikaru90/ee-mod-calendar', sha256: '318979e41f61c5e14addc3cae0b6526b53dfab0b35d8f5b3ae6880554919306f' },
      { id: 'calls', version: '1.7.0', repo: 'hikaru90/ee-mod-calls', sha256: 'ae6d4a510f15f01b802f8fd66353a77e7d337b23726b0d6b1656cd464eb86832' },
      { id: 'connect-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-connect-hub', sha256: 'c97a453c7422e67930c2e9d5ad90510e08658d171db5053ae43e8605979f361d' },
      { id: 'contacts', version: '1.2.0', repo: 'hikaru90/ee-mod-contacts', sha256: '4e3fcb7e56b3adca133275cf6e817c89fb3c57e50b1c5684f51cadc3620d7588' },
      { id: 'contribute', version: '1.0.0', repo: 'hikaru90/ee-mod-contribute', sha256: 'eeb4d6f0e89eaa63783bb4f632dc1101db75bd97b96a343fd89662ed1fde49ca' },
      { id: 'contribute-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '8786429e3a5cc598f22d9f06efc501685a31fc4e01804b82f9de8649a362a226' },
      { id: 'coworkers', version: '1.3.0', repo: 'hikaru90/ee-mod-coworkers', sha256: 'e3ddf50afa2dda59b9356d3a06d4bf9ca4f34f02fa432d41754f11f8ad28c605' },
      { id: 'crm', version: '0.2.0', repo: 'hikaru90/ee-mod-crm', sha256: '2edddc9656c553786dad69b081311570700bf972186931f253c148888ec4aa74' },
      { id: 'demo', version: '1.1.1', repo: 'hikaru90/ee-mod-demo', sha256: '1d2598715db7c3007262ff679b1899892c60c3554532d028bb573813c92d97ab' },
      { id: 'domains', version: '1.2.0', repo: 'hikaru90/ee-mod-domains', sha256: '1df39586cf7a00dc0f7aadf76284f7ffc624ca1d11bb78e504e0065cdacc9346' },
      { id: 'drive', version: '1.2.0', repo: 'hikaru90/ee-mod-drive', sha256: 'ce8fd231e59740402fe34d0eaa765db34e626716a6710f4d0159e0dee49c8695' },
      { id: 'messages', version: '1.2.1', repo: 'hikaru90/ee-mod-messages', sha256: '140cd4d78240b06a8569d70877a532caaf17337b107c07bfabdd9343f40ef029' },
      { id: 'module-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-module-hub', sha256: '049f05a7eab1efe4b63d2e8188c73d1d41510687a3748b0335abaa5af5978c1f' },
      { id: 'recap', version: '1.2.1', repo: 'hikaru90/ee-mod-recap', sha256: 'f063469aa74ac20d73fdf5249b7b61ebceb97e81adc359320c421cce44941ab5' },
      { id: 'repos', version: '1.0.0', repo: 'hikaru90/ee-mod-repos', sha256: 'b9372915e05878dff08c47bb03614d5ab27bb129ebf1542cfd266d929c342268' },
      { id: 'search-console', version: '0.7.0', repo: 'hikaru90/ee-mod-search-console', sha256: '2316352f4042cff72e259f4cb22324abd0cbadd3bcf89737c8e5d52b6a58466a' },
      { id: 'support', version: '0.1.0', repo: 'hikaru90/ee-mod-support', sha256: 'a36355a378b4010815e5a82eb8597ed751226de257d3f273af5251edcb7f07ae' },
      { id: 'trace-hub', version: '1.0.0', repo: 'hikaru90/ee-mod-trace-hub', sha256: '1a6ffedd4ce9d9315dc0573627d439a54a33eaf65b067289b23ca3390f71c6cd' },
      { id: 'traces', version: '1.0.0', repo: 'hikaru90/ee-mod-traces', sha256: '6303bef32cb77b08851ad8d028e4873dff52650485a33f251f3a58d193c434db' },
      { id: 'website', version: '1.1.0', repo: 'hikaru90/ee-mod-website', sha256: 'c0388c8f370cdfeea8d224c78d7b4aae21f02250009f3dad8520f5f02ea1c84c' },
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
