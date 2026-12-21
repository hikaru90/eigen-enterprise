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
      { id: 'brand', version: '1.6.0', repo: 'hikaru90/ee-mod-brand', sha256: 'feacf7dc239c1ed2ddca2e8eefa2f423c45278e8585b528043ebdcb622074fd9' },
      { id: 'calendar', version: '1.11.1', repo: 'hikaru90/ee-mod-calendar', sha256: '41a5bd8a75fad98fcfcc9c1327ee0d988f7dbac012f1372da222d2aabb50e7b3' },
      { id: 'calls', version: '1.13.0', repo: 'hikaru90/ee-mod-calls', sha256: '8a68525bc4d306d3a287ad180683a2c64dbb17ce108cfa4ae8a3acef1f80e661' },
      { id: 'connect-hub', version: '1.0.1', repo: 'hikaru90/ee-mod-connect-hub', sha256: '31d441b424f1e864146c8c6a67058653c48ddc87164178bc7c8a9f86c68c752e' },
      { id: 'contacts', version: '1.4.0', repo: 'hikaru90/ee-mod-contacts', sha256: '94a77416c4cb5d4276c4d86a1fea9c877d13fccb0f2230bf9b4163245e9bfa85' },
      { id: 'contribute', version: '1.4.0', repo: 'hikaru90/ee-mod-contribute', sha256: '939d71020574dd89387c6f7f8304dcf5a7f0dedf8a0495318963acdd6f800830' },
      { id: 'contribute-hub', version: '1.0.1', repo: 'hikaru90/ee-mod-contribute-hub', sha256: '496078de3c9b3d9b90710d5de12da9eaf729ebca449710160168c2079a47b9fe' },
      { id: 'coworkers', version: '1.4.1', repo: 'hikaru90/ee-mod-coworkers', sha256: '48842ea7d2416442a2b8b1f6eeee8e3559fd385e7272db5b7417f57a27e58725' },
      { id: 'crm', version: '0.3.1', repo: 'hikaru90/ee-mod-crm', sha256: 'df5201e4aef4a31a12517bd587344867877ac15b38175b9aa803dedc34edcea9' },
      { id: 'demo', version: '1.3.1', repo: 'hikaru90/ee-mod-demo', sha256: '7fe4ff5bd8e69241e30029950287b89e5657f974b26b8da634a1679883ef6481' },
      { id: 'domains', version: '1.3.1', repo: 'hikaru90/ee-mod-domains', sha256: '9cdc6c843abb8c1d48508eafb962225b565d0ac9f2683331ff01d760c5076218' },
      { id: 'drive', version: '1.6.0', repo: 'hikaru90/ee-mod-drive', sha256: '576ee0e12ffb940bc27639a0b10b92ddd45a36adc5ab4b82eb3c3ee26c6cda5e' },
      { id: 'messages', version: '1.3.1', repo: 'hikaru90/ee-mod-messages', sha256: '335da982000d6b4650c5f622394a1eb3d9828beacf6914f9eb1b5541900b448d' },
      { id: 'module-hub', version: '1.0.1', repo: 'hikaru90/ee-mod-module-hub', sha256: '6622d9a2d96f69dfe145b72ce0e3776e07cfedddca33f1083300ed1bad7bf21b' },
      { id: 'recap', version: '1.4.1', repo: 'hikaru90/ee-mod-recap', sha256: '59fdb567a92f106e07334fca57bcdb925c8691ba26aaf018fbdc706cb86dd32b' },
      { id: 'repos', version: '1.1.1', repo: 'hikaru90/ee-mod-repos', sha256: 'd4ede849e11b544f5b6b92a5da85d5e49568af6aff582e39dababe5948663ad2' },
      { id: 'search-console', version: '0.10.0', repo: 'hikaru90/ee-mod-search-console', sha256: 'ca96d6dd3c9f236767156a2fd5e173619dab19fca0b3a2d163007d7ff9e74fbe' },
      { id: 'support', version: '0.2.2', repo: 'hikaru90/ee-mod-support', sha256: 'cd8414d76d4d168ae4c3a14ee05a352b08823646ff431ef790f815fa1e656a49' },
      { id: 'trace-hub', version: '1.0.1', repo: 'hikaru90/ee-mod-trace-hub', sha256: 'b115037d92ec3bbd7df9e733f3ffc792768116737ac1a8f96b0b03bb1b8dfedb' },
      { id: 'traces', version: '2.0.3', repo: 'hikaru90/ee-mod-traces', sha256: 'f19662f34eeb6ec67c481c763fdf9cf299ab9b144de353b372c66e05d87a4f4a' },
      { id: 'website', version: '1.2.2', repo: 'hikaru90/ee-mod-website', sha256: '6260e4307fb03dc6e7fb6e91a410ee0211aca1ec417cd6422185077f486619cd' },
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
