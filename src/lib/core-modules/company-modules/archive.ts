import { crc32, gunzipSync, inflateRawSync } from 'node:zlib'
import { KernelError } from '$lib/kernel/errors'
import {
  BUNDLE_LIMITS,
  createBundle,
  forbiddenBundlePath,
  ModuleBundleError,
  type BundleFile,
} from '../../../../contracts/module-bundle'
import { MODULE_MANIFEST_FILE } from '../../../../contracts/module-manifest'

/**
 * Unpacks a module file someone dropped (`modules.import`, plan/phase-module-store.md): a .zip or
 * .tar.gz, in memory, never onto the disk. The bytes are untrusted: only regular files and folders
 * with relative paths inside the archive are taken, a link, device or path that leaves the archive
 * refuses the whole file, and the bundle limits (§6.1) hold while it is unpacked, so a small file
 * that unpacks to gigabytes stops at the limit. Every file keeps its exact bytes.
 */

const TAR_BLOCK = 512
/** Folders count too, so an archive of empty folders cannot grow without end. */
const MAX_ENTRIES = BUNDLE_LIMITS.files * 2
const MB = 1024 * 1024

const refuse = (message: string): never => {
  throw new KernelError('invalid_input', message)
}

const utf8 = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return refuse('The module file holds a file name that is not valid UTF-8.')
  }
}

/** Collects entries and enforces paths and limits as they come. */
class Unpacked {
  readonly files: BundleFile[] = []
  private readonly seen = new Set<string>()
  private entries = 0
  private bytes = 0

  /** How many bytes may still be unpacked. */
  get left(): number {
    return BUNDLE_LIMITS.unpackedBytes - this.bytes
  }

  /** Checks an entry's path and counts it, before its content is touched. Returns the clean path; null = the root itself. */
  enter(raw: string, directory: boolean): string | null {
    if (++this.entries > MAX_ENTRIES) refuse(`The module file holds too many entries (at most ${BUNDLE_LIMITS.files} files).`)
    let path = directory ? raw.replace(/\/$/, '') : raw
    // `tar czf x.tar.gz .` writes "./" in front of every path.
    if (directory && path === '.') return null
    if (path.startsWith('./')) path = path.slice(2)
    const segments = path.split('/')
    if (
      path === '' ||
      path.startsWith('/') ||
      /^[A-Za-z]:/.test(path) ||
      path.includes('\\') ||
      path.includes('\0') ||
      segments.some((s) => s === '' || s === '.' || s === '..')
    ) {
      refuse(`The module file holds an unsafe path: ${JSON.stringify(raw.slice(0, 200))}.`)
    }
    if (Buffer.byteLength(path) > 512 || segments.some((s) => Buffer.byteLength(s) > 255)) {
      refuse(`The module file holds a path that is too long: ${JSON.stringify(path.slice(0, 80))}…`)
    }
    if (!directory) {
      if (this.seen.has(path)) refuse(`The module file holds ${path} twice.`)
      this.seen.add(path)
      if (this.seen.size > BUNDLE_LIMITS.files) refuse(`The module file holds more than ${BUNDLE_LIMITS.files} files.`)
    }
    return path
  }

  /** Refuses a size over what is left, before anything of that size is made. */
  room(size: number): void {
    if (size > this.left) refuse(`The module is over ${BUNDLE_LIMITS.unpackedBytes / MB} MB unpacked.`)
  }

  add(path: string, content: Uint8Array, executable: boolean): void {
    this.room(content.byteLength)
    this.bytes += content.byteLength
    this.files.push({ path, content, ...(executable ? { executable: true } : {}) })
  }
}

// ─── zip ─────────────────────────────────────────────────────────────────────

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const S_IFMT = 0o170000

function unzip(zip: Buffer): BundleFile[] {
  const out = new Unpacked()
  const damaged = (): never => refuse('The zip file is damaged.')
  let end = -1
  for (let i = zip.byteLength - 22; i >= Math.max(0, zip.byteLength - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === EOCD && i + 22 + zip.readUInt16LE(i + 20) === zip.byteLength) {
      end = i
      break
    }
  }
  if (end < 0) damaged()
  const count = zip.readUInt16LE(end + 10)
  const start = zip.readUInt32LE(end + 16)
  if (count === 0xffff || start === 0xffffffff) refuse('The zip file uses zip64, which a module never needs.')
  if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 8) !== count) refuse('The zip file is split into parts.')
  let at = start
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== CENTRAL) damaged()
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const crc = zip.readUInt32LE(at + 16)
    const packed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const next = at + 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    const mode = zip.readUInt32LE(at + 38) >>> 16
    const local = zip.readUInt32LE(at + 42)
    if (next > end) damaged()
    const nameBytes = zip.subarray(at + 46, at + 46 + nameLength)
    const name = utf8(nameBytes)
    at = next

    const kind = mode & S_IFMT
    const directory = name.endsWith('/')
    if (kind !== 0 && kind !== (directory ? 0o040000 : 0o100000)) {
      refuse(`${name} is a link or special file; a module holds regular files only.`)
    }
    const path = out.enter(name, directory)
    if (directory || path === null) {
      if (size !== 0) damaged()
      continue
    }
    if (flags & 0x1) refuse('The zip file is encrypted.')
    if (method !== 0 && method !== 8) refuse(`${name} is packed in a way this server does not read (method ${method}).`)
    out.room(size)
    if (local + 30 > start || zip.readUInt32LE(local) !== LOCAL) damaged()
    const localName = zip.readUInt16LE(local + 26)
    const data = local + 30 + localName + zip.readUInt16LE(local + 28)
    // The two headers must agree on the name: tools that read the other one would see another file.
    if (data + packed > start || !zip.subarray(local + 30, local + 30 + localName).equals(nameBytes)) damaged()
    const raw = zip.subarray(data, data + packed)
    let content: Buffer
    if (method === 0) content = Buffer.from(raw)
    else {
      try {
        // Never makes more than the size it claims, which fits what is left.
        content = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
      } catch {
        return damaged()
      }
    }
    if (content.byteLength !== size || crc32(content) >>> 0 !== crc) damaged()
    out.add(path, content, (mode & 0o100) !== 0)
  }
  if (at !== end) damaged()
  return out.files
}

// ─── tar.gz ──────────────────────────────────────────────────────────────────

const text = (field: Uint8Array): string => {
  const nul = field.indexOf(0)
  return utf8(nul === -1 ? field : field.subarray(0, nul))
}

function octal(field: Uint8Array): number {
  const s = Buffer.from(field).toString('latin1').replace(/[\0 ]+$/, '').trimStart()
  return /^[0-7]+$/.test(s) ? parseInt(s, 8) : Number.NaN
}

/** The `path` and `size` a pax header sets for the next entry (its other keys: times, comments, attributes). */
function pax(data: Buffer): { path?: string; size?: number } {
  const out: { path?: string; size?: number } = {}
  let at = 0
  while (at < data.byteLength) {
    const space = data.indexOf(0x20, at)
    const length = space === -1 ? Number.NaN : Number(data.subarray(at, space).toString('latin1'))
    if (!Number.isSafeInteger(length) || length <= space - at + 1 || at + length > data.byteLength) refuse('The tar.gz file is damaged.')
    const record = data.subarray(space + 1, at + length - 1)
    const eq = record.indexOf(0x3d)
    const key = record.subarray(0, eq === -1 ? record.byteLength : eq).toString('latin1')
    const value = record.subarray(eq + 1)
    if (key === 'path') out.path = utf8(value)
    else if (key === 'size') out.size = Number(value.toString('latin1'))
    else if (key.startsWith('GNU.sparse')) refuse('The tar.gz file holds a sparse file, which this server does not read.')
    at += length
  }
  return out
}

function untar(packed: Buffer): BundleFile[] {
  const damaged = (): never => refuse('The tar.gz file is damaged.')
  let tar: Buffer
  try {
    // Headers and padding come on top of the unpacked limit.
    tar = gunzipSync(packed, { maxOutputLength: BUNDLE_LIMITS.unpackedBytes + (2 * MAX_ENTRIES + 20) * 2 * TAR_BLOCK })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      return refuse(`The module is over ${BUNDLE_LIMITS.unpackedBytes / MB} MB unpacked.`)
    }
    return damaged()
  }
  const out = new Unpacked()
  let at = 0
  let ended = false
  let longPath: string | undefined
  let claimed: number | undefined
  while (at + TAR_BLOCK <= tar.byteLength) {
    const h = tar.subarray(at, at + TAR_BLOCK)
    if (h.every((b) => b === 0)) {
      ended = true
      break
    }
    let sum = 0
    for (let i = 0; i < TAR_BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!
    if (octal(h.subarray(148, 156)) !== sum) damaged()
    const size = octal(h.subarray(124, 136))
    const type = String.fromCharCode(h[156]!)
    const start = at + TAR_BLOCK
    at = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK
    if (!Number.isSafeInteger(size) || at > tar.byteLength) damaged()
    const data = tar.subarray(start, start + size)
    // Headers about the archive or the next entry, not files.
    if (type === 'g') {
      const global = pax(data)
      if (global.path !== undefined || global.size !== undefined) damaged()
      continue
    }
    if (type === 'x') {
      const next = pax(data)
      longPath = next.path ?? longPath
      claimed = next.size
      continue
    }
    if (type === 'L') {
      longPath = text(data)
      continue
    }
    const ustar = h.subarray(257, 263).equals(Buffer.from('ustar\0'))
    const prefix = ustar ? text(h.subarray(345, 500)) : ''
    const short = text(h.subarray(0, 100))
    const name = longPath ?? (prefix ? `${prefix}/${short}` : short)
    if (claimed !== undefined && claimed !== size) damaged()
    longPath = undefined
    claimed = undefined
    if (type !== '0' && type !== '\0' && type !== '5') {
      refuse(`${name} is a link or special file; a module holds regular files only.`)
    }
    const directory = type === '5'
    const path = out.enter(name, directory)
    if (directory || path === null) {
      if (size !== 0) damaged()
      continue
    }
    out.room(size)
    out.add(path, Buffer.from(data), (octal(h.subarray(100, 108)) & 0o100) !== 0)
  }
  if (!ended) damaged()
  return out.files
}

// ─── The module inside ───────────────────────────────────────────────────────

/** What macOS adds beside the files when a folder is compressed: never part of a module. */
function macExtra(path: string): boolean {
  const segments = path.split('/')
  const base = segments[segments.length - 1]!
  return segments[0] === '__MACOSX' || base === '.DS_Store' || base.startsWith('._')
}

/** The archive's bytes from its base64, at most the packed limit. */
export function decodeArchive(b64: string): Buffer {
  const tooBig = () => refuse(`The module file is over ${BUNDLE_LIMITS.packedBytes / MB} MB.`)
  if (b64.length > Math.ceil(BUNDLE_LIMITS.packedBytes / 3) * 4) tooBig()
  if (b64 === '' || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) refuse('The module file did not arrive as base64.')
  const bytes = Buffer.from(b64, 'base64')
  if (bytes.byteLength > BUNDLE_LIMITS.packedBytes) tooBig()
  return bytes
}

/**
 * The module's files, relative to its folder: one folder wrapped around everything is taken off,
 * module.yaml and LICENSE must be there, and everything a bundle may not hold is refused.
 */
export function unpackModule(archive: Buffer): BundleFile[] {
  let files: BundleFile[]
  if (archive.byteLength > 4 && archive.readUInt32LE(0) === LOCAL) files = unzip(archive)
  else if (archive.byteLength > 2 && archive[0] === 0x1f && archive[1] === 0x8b) files = untar(archive)
  else return refuse('This is not a module file. Choose a .zip or .tar.gz.')
  files = files.filter((f) => !macExtra(f.path))
  if (!files.some((f) => f.path === MODULE_MANIFEST_FILE)) {
    const top = files[0]?.path.split('/')[0]
    if (top !== undefined && files.every((f) => f.path.startsWith(`${top}/`))) {
      files = files.map((f) => ({ ...f, path: f.path.slice(top.length + 1) }))
    }
  }
  if (!files.some((f) => f.path === MODULE_MANIFEST_FILE)) refuse(`The module file has no ${MODULE_MANIFEST_FILE}.`)
  if (!files.some((f) => f.path === 'LICENSE')) refuse('The module file has no LICENSE.')
  const forbidden = files.find((f) => forbiddenBundlePath(f.path) !== null)
  if (forbidden) refuse(`${forbidden.path} can't be in a module: ${forbiddenBundlePath(forbidden.path)}.`)
  try {
    // The bundle's own rules, all of them (lockfile, a file that is also a folder, the packed limit).
    createBundle(files, new Date(0))
  } catch (err) {
    if (!(err instanceof ModuleBundleError)) throw err
    const [first, ...more] = err.problems
    refuse(
      `The module file can't be used: ${first!.path ? `${first!.path} ` : ''}${first!.message}${more.length > 0 ? ` (and ${more.length} more)` : ''}.`,
    )
  }
  return files
}
