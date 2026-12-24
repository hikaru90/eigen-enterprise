import { gzipSync } from 'node:zlib'
import { zipSync, type Zippable } from 'fflate'
import { describe, expect, it } from 'vitest'
import { BUNDLE_LIMITS } from '../../../../contracts/module-bundle'
import { decodeArchive, unpackModule } from './archive'
import { tarGz, type TarItem } from './testing/tar'

/** `modules.import`'s unpacking (plan/phase-module-store.md): hostile archives are refused, honest ones keep every byte. */

const enc = (s: string) => new TextEncoder().encode(s)
const BINARY = Uint8Array.from({ length: 1024 }, (_, i) => (i * 7) % 256)
const base: Record<string, Uint8Array> = { 'module.yaml': enc('id: x\n'), LICENSE: enc('Apache\r\n') }
const zip = (extra: Zippable = {}, files: Zippable = base) => Buffer.from(zipSync({ ...files, ...extra }))
const tar = (extra: TarItem[] = []) => tarGz([...Object.entries(base).map(([path, content]) => ({ path, content })), ...extra])
const paths = (b: Buffer) => unpackModule(b).map((f) => f.path).sort()

describe('honest module files', () => {
  it('zip and tar.gz keep every byte and the executable bit, with or without one wrapping folder', () => {
    const zipped = zip({}, { 'my-mod/module.yaml': base['module.yaml']!, 'my-mod/LICENSE': base.LICENSE!, 'my-mod/a/pic.bin': BINARY, 'my-mod/run.sh': [enc('#!/bin/sh\n'), { os: 3, attrs: (0o100755 << 16) >>> 0 }] })
    const tarred = tarGz([
      { path: './', type: '5' },
      { path: './module.yaml', content: base['module.yaml'] },
      { path: './LICENSE', content: base.LICENSE },
      { path: './a/', type: '5' },
      { path: './a/pic.bin', content: BINARY },
      { path: './run.sh', content: enc('#!/bin/sh\n'), mode: 0o755 },
    ])
    for (const archive of [zipped, tarred]) {
      const files = unpackModule(archive)
      expect(files.map((f) => f.path).sort()).toEqual(['LICENSE', 'a/pic.bin', 'module.yaml', 'run.sh'])
      expect(Buffer.from(files.find((f) => f.path === 'a/pic.bin')!.content).equals(Buffer.from(BINARY))).toBe(true)
      expect(Buffer.from(files.find((f) => f.path === 'LICENSE')!.content).toString()).toBe('Apache\r\n')
      expect(files.filter((f) => f.executable).map((f) => f.path)).toEqual(['run.sh'])
    }
  })

  it('takes git archive (a global pax header), long names (pax and GNU), and drops what macOS adds', () => {
    const long = `${'d'.repeat(90)}/${'f'.repeat(90)}.ts`
    expect(
      paths(
        tarGz([
          { path: 'pax_global_header', type: 'g', content: enc('52 comment=0123456789012345678901234567890123456789\n') },
          { path: 'module.yaml', content: base['module.yaml'] },
          { path: 'LICENSE', content: base.LICENSE },
          { path: '././@LongLink', type: 'L', content: enc(`${long}\0`) },
          { path: 'short', content: enc('1') },
          { path: '._module.yaml', content: enc('mac') },
        ]),
      ),
    ).toEqual(['LICENSE', long, 'module.yaml'].sort())
    expect(paths(zip({ '__MACOSX/m/._module.yaml': enc('x'), 'm/.DS_Store': enc('x') }, { 'm/module.yaml': base['module.yaml']!, 'm/LICENSE': base.LICENSE! }))).toEqual(['LICENSE', 'module.yaml'])
  })
})

describe('hostile module files', () => {
  it.each(['../escape.ts', '/etc/passwd', 'a/../../b', 'a//b', 'a/./b', 'C:/x', 'a\\..\\b'])('refuses the path %s', (path) => {
    expect(() => unpackModule(zip({ [path]: enc('x') }))).toThrow(/unsafe path/)
    expect(() => unpackModule(tar([{ path, content: enc('x') }]))).toThrow(/unsafe path/)
  })

  it('refuses symlinks, hard links, devices and pipes', () => {
    expect(() => unpackModule(zip({ link: [enc('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0 }] }))).toThrow(/link or special file/)
    for (const type of ['1', '2', '3', '4', '6']) {
      expect(() => unpackModule(tar([{ path: 'x', type, link: '/etc/passwd' }]))).toThrow(/link or special file/)
    }
  })

  it('stops at the unpacked limit while unpacking (zip and gzip bombs)', () => {
    const big = new Uint8Array(BUNDLE_LIMITS.unpackedBytes + 1)
    expect(zip({ big }).byteLength).toBeLessThan(100_000)
    expect(() => unpackModule(zip({ big }))).toThrow(/over 20 MB unpacked/)
    expect(() => unpackModule(tar([{ path: 'big', content: big }]))).toThrow(/over 20 MB unpacked/)
    expect(() => unpackModule(gzipSync(Buffer.alloc(200 * 1024 * 1024)))).toThrow(/over 20 MB unpacked/)
    // Many files that fit alone and not together.
    const half = new Uint8Array(BUNDLE_LIMITS.unpackedBytes / 2)
    expect(() => unpackModule(zip({ a: half, b: half }))).toThrow(/over 20 MB unpacked/)
  })

  it('a zip that lies about a size is damaged, not unpacked further', () => {
    const lying = zip({ big: new Uint8Array(1024 * 1024) })
    // The central directory's uncompressed size of the last entry becomes 10 bytes.
    const at = lying.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    lying.writeUInt32LE(10, at + 24)
    expect(() => unpackModule(lying)).toThrow(/damaged/)
  })

  it('a zip whose two headers name different files is damaged', () => {
    const two = zip({ 'abc.ts': enc('x') })
    const local = two.indexOf(Buffer.from('abc.ts'))
    two.write('xyz.ts', local)
    expect(() => unpackModule(two)).toThrow(/damaged/)
  })

  it('refuses more than 5000 files, a path listed twice, a file that is also a folder', () => {
    const many = Object.fromEntries(Array.from({ length: BUNDLE_LIMITS.files }, (_, i) => [`f/${i}`, enc('')]))
    expect(() => unpackModule(zip(many))).toThrow(/more than 5000 files/)
    expect(() => unpackModule(tar([{ path: 'module.yaml', content: enc('id: y') }]))).toThrow(/module\.yaml twice/)
    expect(() => unpackModule(tar([{ path: 'a', content: enc('') }, { path: 'a/b', content: enc('') }]))).toThrow(/both a file and a directory/)
  })

  it('refuses what a bundle never holds, a missing manifest or licence, two wrapping folders, and other files', () => {
    expect(() => unpackModule(zip({ '.env': enc('KEY=1') }))).toThrow(/\.env can't be in a module/)
    expect(() => unpackModule(zip({ 'node_modules/x/i.js': enc('') }))).toThrow(/node_modules/)
    expect(() => unpackModule(zip({}, { LICENSE: enc('x') }))).toThrow(/no module\.yaml/)
    expect(() => unpackModule(zip({}, { 'module.yaml': enc('x') }))).toThrow(/no LICENSE/)
    expect(() => unpackModule(zip({}, { 'a/b/module.yaml': enc('x'), 'a/b/LICENSE': enc('x') }))).toThrow(/no module\.yaml/)
    expect(() => unpackModule(Buffer.from('hello there'))).toThrow(/Choose a \.zip or \.tar\.gz/)
    expect(() => unpackModule(tar().subarray(0, 60))).toThrow(/damaged/)
    expect(() => unpackModule(zip().subarray(0, 60))).toThrow(/damaged/)
  })

  it('refuses base64 that is not base64 or over 8 MB packed', () => {
    expect(() => decodeArchive('not base64!')).toThrow(/base64/)
    expect(() => decodeArchive(Buffer.alloc(BUNDLE_LIMITS.packedBytes + 1).toString('base64'))).toThrow(/over 8 MB/)
    expect(decodeArchive(Buffer.from(BINARY).toString('base64')).equals(Buffer.from(BINARY))).toBe(true)
  })
})
