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
      { id: 'brand', version: '1.7.0', repo: 'hikaru90/ee-mod-brand', sha256: 'a3b4a9280a0cd0f1fb8834a7d9d6726150346ab2d2f6d2044fa4d8eabd94b8e4' },
      { id: 'calendar', version: '1.12.0', repo: 'hikaru90/ee-mod-calendar', sha256: '48e8429fc8a10ed52cb0f45583e946ae186c1215b1aa9032a6058a7c2d2f4795' },
      { id: 'calls', version: '1.14.0', repo: 'hikaru90/ee-mod-calls', sha256: 'e47be53f9eb21fbc7cfb32bffd34caf0e2c7bbce1989eb43a9f19719bf229086' },
      { id: 'connect-hub', version: '1.1.0', repo: 'hikaru90/ee-mod-connect-hub', sha256: '69ce56205db8ee6a05af88292a55d84d03c4318d8fc7bf32cb3435cc636b0925' },
      { id: 'contacts', version: '1.5.0', repo: 'hikaru90/ee-mod-contacts', sha256: '6a911b960a2d6753dc3e5bc0149dbdc58e1ee4dd806d927ee547ea0d97b51fbe' },
      { id: 'contribute', version: '1.5.0', repo: 'hikaru90/ee-mod-contribute', sha256: '907ee59e77424d2e347438382bed67017f9786046e3dc72afa26d27500bd468b' },
      { id: 'contribute-hub', version: '1.1.0', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '51ac7ef7159d3d1b67b5cf1f3a805cba852b05f8e04cf134245727add41b1191' },
      { id: 'coworkers', version: '1.5.0', repo: 'hikaru90/ee-mod-coworkers', sha256: 'de4ff2f02e4d54597ee75a5a746e6ce8380a3218ec539767599e46eff0ee4808' },
      { id: 'crm', version: '0.4.0', repo: 'hikaru90/ee-mod-crm', sha256: '4dc2714d9c8d184d75ea823e3ad9e83825eb204588e29a8031a25c6c9d320c3b' },
      { id: 'demo', version: '1.4.0', repo: 'hikaru90/ee-mod-demo', sha256: 'a1fa7346d019193863cd771c88e54fce8dcc280913c1a358995498fd7fa372f6' },
      { id: 'domains', version: '1.4.0', repo: 'hikaru90/ee-mod-domains', sha256: 'd6b3fcc036740e9ccac81d3968151442b076d7f6bbe6cbdc8dbcf2768c709791' },
      { id: 'drive', version: '1.7.0', repo: 'hikaru90/ee-mod-drive', sha256: '120ca1bb9b81d4d1f3371e30fac083acbe7f3e2b3d63df080db48be5f6381535' },
      { id: 'messages', version: '1.5.0', repo: 'hikaru90/ee-mod-messages', sha256: '0c9b1a5873fa2fa3200780d47d144a1a0d7d713a4a59198f208b7bd909dfc211' },
      { id: 'module-hub', version: '1.1.0', repo: 'hikaru90/ee-mod-module-hub', sha256: 'b9cec388199fffd203152430c27e10cd2bc6514f2672c0972bb91976097d29e3' },
      { id: 'recap', version: '1.5.0', repo: 'hikaru90/ee-mod-recap', sha256: 'bea4c09f9a427e59855c214cb3842e830f5fc47f89d396ef6cf479b267a40f83' },
      { id: 'repos', version: '1.2.0', repo: 'hikaru90/ee-mod-repos', sha256: '98df4dc946dfccbc1c90dfeeb5893170e8aecfa0008fecf109411aeee88f1618' },
      { id: 'search-console', version: '0.11.0', repo: 'hikaru90/ee-mod-search-console', sha256: '471b882f825179e1b10f4cef9bae4f3f4124ddb4ddb0d13fe71bf89cc4f18096' },
      { id: 'support', version: '0.4.0', repo: 'hikaru90/ee-mod-support', sha256: 'ed35321c942bad11d24577c26df7b87feeda594f9646c560513a9527d69d6236' },
      { id: 'trace-hub', version: '1.1.0', repo: 'hikaru90/ee-mod-trace-hub', sha256: 'b77b728c1ae7e736d81401cff29a09a07eb4cf1b8b090321843494e408529c66' },
      { id: 'traces', version: '2.1.0', repo: 'hikaru90/ee-mod-traces', sha256: 'f900854565a6fc8d6231c44e5b52f53cfb3c8c344fdfab0182b999fd7ec5ef89' },
      { id: 'website', version: '1.3.0', repo: 'hikaru90/ee-mod-website', sha256: 'f1bb4d2121b0efe41b5f2595d2a4237aa1c07c920f4d77fc9477f02ba9fc3a8c' },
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
