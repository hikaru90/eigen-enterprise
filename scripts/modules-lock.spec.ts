import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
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
  it('accepts the shipped lock: all 18 official modules, each from its own repo (plan/phase-module-repos.md §4)', () => {
    expect(readModulesLock()).toEqual([
      { id: 'brand', version: '1.10.1', repo: 'hikaru90/ee-mod-brand', sha256: '348263dbe439460aeca43496b4d1e24249d45492d3ea44c2cbd9fb359a43778f' },
      { id: 'business-ledger', version: '0.1.0', repo: 'hikaru90/ee-mod-business-ledger', sha256: '5344219af90745deb95963471d0be8e773cc39572a624ac766c0ff74a56137e2' },
      { id: 'calendar', version: '1.15.1', repo: 'hikaru90/ee-mod-calendar', sha256: '4da0de5ecc8770c77fd4011d2ba2d9f406182b3cf4e420a1b61de5309c0faffa' },
      { id: 'calls', version: '1.16.0', repo: 'hikaru90/ee-mod-calls', sha256: '88b9461de029f1a927e845c00e860cbaf21e678e8a4a8e127a4a69b13fd0b207' },
      { id: 'contacts', version: '1.7.0', repo: 'hikaru90/ee-mod-contacts', sha256: 'a71ba8f2872b90d3e41f41d7ed6131311acec90860d580216e1482eecfc5db1b' },
      { id: 'contribute', version: '1.6.0', repo: 'hikaru90/ee-mod-contribute', sha256: '362652c5d8a8248d0124969f1049d567604cf2428bf3d559d2fe4cf2afb618b5' },
      { id: 'coworkers', version: '1.7.0', repo: 'hikaru90/ee-mod-coworkers', sha256: '456b705756d3928d593f4323367c75eedc3cc3ad7997aa2e3005a1ac4f96f53c' },
      { id: 'crm', version: '0.6.1', repo: 'hikaru90/ee-mod-crm', sha256: '764b776b4b7fd7603a10fdcd0d3d531e97be45a6a6262e25c3732063ecccdf2a' },
      { id: 'demo', version: '1.5.0', repo: 'hikaru90/ee-mod-demo', sha256: '716007d6d6c22ab7a3ab840124a74d8a89543703a0494446b247aa3dd84a836d' },
      { id: 'domains', version: '1.5.0', repo: 'hikaru90/ee-mod-domains', sha256: 'a3fff7a0e4113d9fa67e18b63b4e820afc8f21ee37f11f7866e834206f0bc6e9' },
      { id: 'drive', version: '1.9.0', repo: 'hikaru90/ee-mod-drive', sha256: '3c8cab66fdb5b81d22178e6d88fb0e493a868cb70d731697e34537a70023e84e' },
      { id: 'messages', version: '1.7.0', repo: 'hikaru90/ee-mod-messages', sha256: 'd59669d1e3a7da30ab9238bf57b63370cbac0a0f67767eda1482656f45af10f0' },
      { id: 'recap', version: '1.6.0', repo: 'hikaru90/ee-mod-recap', sha256: '70e25a7cb7b718e7acc86c60f8153601a5993bd41d14e860b6377e4d60c3b86f' },
      { id: 'repos', version: '1.3.0', repo: 'hikaru90/ee-mod-repos', sha256: 'e350507c5c0b361619d0250d8bf04691e8b60058e76aefce42d2b0383c009c73' },
      { id: 'search-console', version: '0.12.0', repo: 'hikaru90/ee-mod-search-console', sha256: '54adac5fd5794354ba3ba71c8ea564ca79efede5f0443f0d791efa596d7522cb' },
      { id: 'support', version: '0.6.4', repo: 'hikaru90/ee-mod-support', sha256: '08dedb4faf96de69b683ff7088a5c61fad72c8e3622e322660a53bca11f65e4e' },
      { id: 'traces', version: '2.2.0', repo: 'hikaru90/ee-mod-traces', sha256: '6e119cdefe79d1947f087d5b862651f9b74a8bed64101a0038e7bf777fd94836' },
      { id: 'website', version: '1.4.0', repo: 'hikaru90/ee-mod-website', sha256: 'bfdb8c070c399cedca9bed255a959043b1d907e21106af64fe8ab8f418e673e1' },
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

  it('copies fetched bundles and pins their versions beside source-built ones', async () => {
    const from = path.join(tmp, 'fetched')
    const dist = path.join(tmp, 'dist')
    mkdirSync(path.join(from, 'recap/1.2.0'), { recursive: true })
    writeFileSync(path.join(from, 'recap/1.2.0/module.json'), '{}')
    mkdirSync(dist)
    writeFileSync(path.join(dist, 'DISTRIBUTION.json'), JSON.stringify({ modules: { website: '2.0.0' } }))
    await distributeLocked({ from, dist, lock: [{ id: 'recap', ...good.recap }] })
    expect(existsSync(path.join(dist, 'recap/1.2.0/module.json'))).toBe(true)
    expect(JSON.parse(readFileSync(path.join(dist, 'DISTRIBUTION.json'), 'utf8'))).toEqual({ modules: { recap: '1.2.0', website: '2.0.0' } })
  })

  it('fails loudly when a locked module was not fetched', async () => {
    await expect(distributeLocked({ from: path.join(tmp, 'none'), dist: path.join(tmp, 'dist'), lock: [{ id: 'recap', ...good.recap }] })).rejects.toThrow(/run modules-lock.mjs fetch first/)
  })

  it('leaves the distribution untouched for an empty lock', async () => {
    const dist = path.join(tmp, 'dist')
    mkdirSync(dist)
    writeFileSync(path.join(dist, 'DISTRIBUTION.json'), JSON.stringify({ modules: { website: '2.0.0' } }))
    await distributeLocked({ from: path.join(tmp, 'none'), dist, lock: [] })
    expect(JSON.parse(readFileSync(path.join(dist, 'DISTRIBUTION.json'), 'utf8'))).toEqual({ modules: { website: '2.0.0' } })
  })
})

describe('the command line', () => {
  it('runs without node_modules: release.sh validates and fetches before any npm ci', () => {
    const bare = mkdtempSync(path.join(tmpdir(), 'modules-lock-bare-'))
    try {
      const repo = path.resolve(import.meta.dirname, '..')
      for (const file of ['scripts/modules-lock.mjs', 'scripts/modules-lock-file.mjs', 'ee/src/release-key.ts', 'contracts/official-module.ts', 'modules.lock.json', 'package.json'])
        cpSync(path.join(repo, file), path.join(bare, file), { recursive: true })
      expect(execFileSync(process.execPath, ['scripts/modules-lock.mjs', 'validate'], { cwd: bare, encoding: 'utf8' })).toMatch(/module\(s\) pinned/)
    } finally {
      rmSync(bare, { recursive: true, force: true })
    }
  })
})
