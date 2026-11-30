import { generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { BACKUP_PLACEHOLDER, sha256Hex } from '../../../ee/src/release-key'
import { packBundle } from '../../../scripts/module-release-pack.mjs'
import {
  extractModuleTarball,
  moduleTarballName,
  readModuleTarball,
  verifyModuleRelease,
} from './verify'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')
const keys = {
  current: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  backup: BACKUP_PLACEHOLDER,
}
const sigOf = (m: string, key = privateKey) => sign(null, Buffer.from(m), key).toString('base64')

const scratch = mkdtempSync(join(tmpdir(), 'module-verify-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

function bundle(): string {
  const dir = mkdtempSync(join(scratch, 'b-'))
  writeFileSync(join(dir, 'module.json'), '{"id":"relfix"}\n')
  mkdirSync(join(dir, 'client', 'chunks'), { recursive: true })
  writeFileSync(join(dir, 'client', 'chunks', 'a.js'), 'export const a = 1\n')
  writeFileSync(join(dir, 'server.mjs'), 'export default {}\n')
  return dir
}

/** A gzip'd ustar with raw entries, for archives the packer would never make. */
function rawTar(entries: { name: string; type: string; data?: string }[]): Buffer {
  const parts: Buffer[] = []
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '')
    const h = Buffer.alloc(512)
    h.write(e.name, 0, 100)
    h.write('0000644\0', 100)
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124)
    h.fill(' ', 148, 156)
    h.write(e.type, 156)
    h.write('ustar\0', 257)
    h.write('00', 263)
    let sum = 0
    for (const b of h) sum += b
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(parts))
}

const release = (tarball: Buffer, name = moduleTarballName('relfix', '0.2.0')) => {
  const sums = `${sha256Hex(tarball)}  ${name}\n`
  return { id: 'relfix', version: '0.2.0', sums, signature: sigOf(sums), tarball, keys }
}

describe('verifyModuleRelease', () => {
  it('accepts a tarball listed in a SHA256SUMS signed by the release key', () => {
    expect(() => verifyModuleRelease(release(packBundle(bundle())))).not.toThrow()
  })

  it('refuses a SHA256SUMS signed by another key', () => {
    const r = release(packBundle(bundle()))
    expect(() => verifyModuleRelease({ ...r, signature: sigOf(r.sums, other.privateKey) })).toThrow(
      /module relfix 0\.2\.0 is refused: the release SHA256SUMS is not signed by the eigenEnterprise release key/,
    )
  })

  it('refuses a tarball whose sha256 is not the signed one', () => {
    const r = release(packBundle(bundle()))
    expect(() =>
      verifyModuleRelease({ ...r, tarball: Buffer.concat([r.tarball, Buffer.from('x')]) }),
    ).toThrow(/module relfix 0\.2\.0 is refused: checksum mismatch for relfix-0\.2\.0\.tar\.gz/)
  })

  it('refuses a signed SHA256SUMS that does not list this tarball', () => {
    expect(() => verifyModuleRelease(release(packBundle(bundle()), 'relfix-0.1.0.tar.gz'))).toThrow(
      /does not list relfix-0\.2\.0\.tar\.gz/,
    )
  })
})

describe('the module tarball', () => {
  it('packs reproducibly: the same bundle gives the same bytes', () => {
    const dir = bundle()
    expect(sha256Hex(packBundle(dir))).toBe(sha256Hex(packBundle(dir)))
  })

  it('unpacks what was packed, files and directories', () => {
    const dest = join(scratch, 'out-ok')
    extractModuleTarball(packBundle(bundle()), dest)
    expect(readFileSync(join(dest, 'client', 'chunks', 'a.js'), 'utf8')).toBe(
      'export const a = 1\n',
    )
    expect(readFileSync(join(dest, 'module.json'), 'utf8')).toBe('{"id":"relfix"}\n')
  })

  it.each([
    [
      'a ../ entry',
      [{ name: '../evil.mjs', type: '0', data: 'x' }],
      /"\.\.\/evil\.mjs" has an empty, "\." or "\.\." segment/,
    ],
    [
      'a nested ../ entry',
      [{ name: 'client/../../evil', type: '0', data: 'x' }],
      /has an empty, "\." or "\.\." segment/,
    ],
    [
      'an absolute path',
      [{ name: '/etc/evil', type: '0', data: 'x' }],
      /"\/etc\/evil" is not a relative path/,
    ],
    ['a symlink', [{ name: 'server.mjs', type: '2' }], /server\.mjs is a link/],
    ['a hard link', [{ name: 'server.mjs', type: '1' }], /server\.mjs is a link/],
    ['a device', [{ name: 'dev', type: '3' }], /type "3" entry/],
  ])('refuses %s and writes nothing', (_, entries, error) => {
    const tar = rawTar([{ name: 'module.json', type: '0', data: '{}' }, ...entries])
    expect(() => readModuleTarball(tar)).toThrow(error)
    const dest = join(scratch, `out-${Math.random().toString(16).slice(2)}`)
    expect(() => extractModuleTarball(tar, dest)).toThrow(error)
    expect(existsSync(dest)).toBe(false)
    expect(existsSync(join(scratch, 'evil.mjs'))).toBe(false)
  })

  it('refuses a truncated archive', () => {
    const raw = gunzipSync(packBundle(bundle()))
    expect(() => readModuleTarball(gzipSync(raw.subarray(0, 512)))).toThrow(/truncated|cut off/)
  })
})
